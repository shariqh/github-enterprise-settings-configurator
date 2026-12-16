import { createHash } from "node:crypto";

const DEFAULT_DATE = "1970-01-01T00:00:00.000Z";
const MAX_EVIDENCE_CHARS = 12000;
const REPLACEMENT_CHARACTER = "\uFFFD";
const DISPOSITIONS = [
  "Update required",
  "No impact",
  "Already covered",
  "Defer until GA",
  "Needs product SME",
];

export const GHES_RELEASE_KINDS = {
  FEATURE_CANDIDATE: "ghes-feature-release-candidate",
  FEATURE_STABLE: "ghes-feature-release-stable",
  PATCH: "ghes-patch-release",
  LIFECYCLE: "ghes-lifecycle-change",
  VERSION_DISCOVERED: "ghes-version-discovered",
};

export const GHES_CANDIDATE_LABELS = {
  [GHES_RELEASE_KINDS.FEATURE_CANDIDATE]: "GHES feature release candidate",
  [GHES_RELEASE_KINDS.FEATURE_STABLE]: "GHES feature release (stable)",
  [GHES_RELEASE_KINDS.PATCH]: "GHES patch release",
  [GHES_RELEASE_KINDS.LIFECYCLE]: "GHES lifecycle / closing-down change",
  [GHES_RELEASE_KINDS.VERSION_DISCOVERED]: "GHES newly discovered version",
};

export function normalizeWhitespace(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeNumericEntity(code, radix) {
  const codePoint = Number.parseInt(code, radix);
  const isScalarValue = Number.isInteger(codePoint)
    && codePoint >= 0
    && codePoint <= 0x10FFFF
    && (codePoint < 0xD800 || codePoint > 0xDFFF);
  return isScalarValue ? String.fromCodePoint(codePoint) : REPLACEMENT_CHARACTER;
}

export function decodeEntities(value) {
  return String(value ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, code) => decodeNumericEntity(code, 10))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => decodeNumericEntity(code, 16))
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

export function stripMarkup(value) {
  const decoded = decodeEntities(value);
  return normalizeWhitespace(
    decodeEntities(
      decoded
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " "),
    ),
  );
}

export function canonicalizeUrl(value) {
  try {
    const url = new URL(normalizeWhitespace(value));
    url.hash = "";
    // The changelog moved from github.blog to blog.github.com in December 2026.
    // Keep the original host so candidate keys and fingerprints of entries
    // already filed as review issues stay stable; github.blog still redirects.
    if (url.hostname === "blog.github.com" && url.pathname.startsWith("/changelog/")) {
      url.hostname = "github.blog";
    }
    for (const key of [...url.searchParams.keys()]) {
      if (key.startsWith("utm_") || key === "ref" || key === "source") {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();
    return url.toString();
  } catch {
    return normalizeWhitespace(value);
  }
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function toIsoDate(value) {
  if (!value) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? null : date.toISOString();
}

function slugify(value) {
  return normalizeWhitespace(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 100);
}

function extractXmlTag(block, tagName) {
  const match = block.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i"));
  return match?.[1] ?? "";
}

export function parseRss(raw, source) {
  const blocks = String(raw).match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
  return blocks.map((block) => {
    const title = stripMarkup(extractXmlTag(block, "title"));
    const url = canonicalizeUrl(stripMarkup(extractXmlTag(block, "link")));
    const guid = stripMarkup(extractXmlTag(block, "guid"));
    const summary = stripMarkup(
      extractXmlTag(block, "description") || extractXmlTag(block, "content:encoded"),
    );
    const publishedAt = toIsoDate(stripMarkup(extractXmlTag(block, "pubDate")));
    return {
      id: url || guid || `${source.url}#${slugify(title)}`,
      sourceId: source.id,
      sourceLabel: source.label,
      sourceUrl: source.url,
      title,
      url: url || source.url,
      publishedAt,
      summary,
      deployments: source.deployments ?? [],
      sourceVersion: source.version ?? null,
    };
  });
}

export function parseHtmlSections(raw, source) {
  const documentHtml = String(raw)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  const mainMatch = documentHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const html = mainMatch?.[1] ?? documentHtml;
  const titleMatch = documentHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const documentTitle = stripMarkup(titleMatch?.[1] ?? source.label);
  const levels = source.headingLevels ?? [2, 3];
  const headingPattern = new RegExp(
    `<h(${levels.join("|")})\\b[^>]*>([\\s\\S]*?)<\\/h\\1>`,
    "gi",
  );
  const headings = [...html.matchAll(headingPattern)];

  if (headings.length === 0) {
    const summary = stripMarkup(html);
    return [{
      id: source.url,
      sourceId: source.id,
      sourceLabel: source.label,
      sourceUrl: source.url,
      title: documentTitle,
      url: source.url,
      publishedAt: null,
      summary,
      deployments: source.deployments ?? [],
      sourceVersion: source.version ?? null,
    }];
  }

  return headings.map((heading, index) => {
    const sectionTitle = stripMarkup(heading[2]).replace(/\s*\.\s*/g, ".");
    const start = (heading.index ?? 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? html.length;
    const summary = stripMarkup(html.slice(start, end));
    const anchor = slugify(sectionTitle);
    const sectionId = `${anchor}-${sha256(sectionTitle.toLowerCase()).slice(0, 12)}`;
    return {
      id: `${source.url}#${sectionId}`,
      sourceId: source.id,
      sourceLabel: source.label,
      sourceUrl: source.url,
      title: sectionTitle || documentTitle,
      url: `${source.url}#${anchor}`,
      publishedAt: extractReleaseDate(summary),
      summary,
      deployments: source.deployments ?? [],
      sourceVersion: source.version ?? null,
    };
  });
}

export function parseHtmlPage(raw, source) {
  const documentHtml = String(raw)
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  const mainMatch = documentHtml.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const titleMatch = documentHtml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const title = stripMarkup(titleMatch?.[1] ?? source.label);
  return [{
    id: source.url,
    sourceId: source.id,
    sourceLabel: source.label,
    sourceUrl: source.url,
    title,
    url: source.url,
    publishedAt: null,
    summary: stripMarkup(mainMatch?.[1] ?? documentHtml),
    deployments: source.deployments ?? [],
    sourceVersion: source.version ?? null,
  }];
}

function extractReleaseDate(value) {
  const match = String(value).match(/\brelease date:\s*(\d{4}-\d{2}-\d{2})\b/i);
  return match ? toIsoDate(`${match[1]}T00:00:00Z`) : null;
}

/**
 * Compares two "major.minor" GHES version strings. Returns a positive number
 * when `a` is newer than `b`, negative when older, and 0 when equal.
 */
export function compareGhesVersions(a, b) {
  const [aMajor, aMinor] = String(a).split(".").map(Number);
  const [bMajor, bMinor] = String(b).split(".").map(Number);
  if (!Number.isFinite(aMajor) || !Number.isFinite(bMajor)) {
    throw new Error(`Invalid GHES version comparison: ${a} vs ${b}`);
  }
  return aMajor !== bMajor ? aMajor - bMajor : aMinor - bMinor;
}

function maxGhesVersion(versions) {
  return versions.reduce((max, value) => (compareGhesVersions(value, max) > 0 ? value : max));
}

/**
 * Validates that a URL the tool is about to follow is an authoritative
 * GitHub Docs URL, before any dynamically constructed request. This is the
 * single SSRF choke point for GHES release discovery: URLs are only ever
 * built from a checked-in template plus a version string that has already
 * been validated against `^\d+\.\d+$`, and are still re-checked here against
 * an explicit host and path allow-list.
 */
export function assertAllowedDocsUrl(rawUrl, ghesRelease) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`Refusing malformed product-watch URL: ${rawUrl}`);
  }
  if (url.protocol !== "https:") {
    throw new Error(`Refusing non-https product-watch URL: ${rawUrl}`);
  }
  const allowedHosts = ghesRelease?.allowedHosts ?? [];
  if (!allowedHosts.includes(url.hostname)) {
    throw new Error(`Refusing product-watch URL with disallowed host: ${url.hostname}`);
  }
  const prefix = ghesRelease?.allowedPathPrefix;
  if (prefix && !url.pathname.startsWith(prefix)) {
    throw new Error(`Refusing product-watch URL with disallowed path: ${url.pathname}`);
  }
  return url;
}

function isTrackedGhesVersion(version, ghesRelease) {
  if (!ghesRelease || !version) {
    return true;
  }
  if (ghesRelease.modeledVersions.includes(version)) {
    return true;
  }
  return compareGhesVersions(version, maxGhesVersion(ghesRelease.modeledVersions)) > 0;
}

// Header substrings that must all be present (case-insensitively) for a
// table to be treated as the GHES "all releases" index, rather than blindly
// trusting the first <table> on the page. This lets parsing skip an
// unrelated table (for example a "supported browsers" or "migration path"
// table) that happens to precede the real releases table, and it lets a
// page whose releases table has lost its expected structure fail to match
// any table at all -- which is then caught as a structural invariant
// violation below instead of silently returning zero entries.
const GHES_RELEASES_TABLE_REQUIRED_HEADERS = ["version", "supported", "release notes"];

function isGhesReleasesTableHeader(headers) {
  return GHES_RELEASES_TABLE_REQUIRED_HEADERS.every(
    (name) => tableColumnIndex(headers, name) >= 0,
  );
}

function parseTableRows(tableInnerHtml) {
  const rowMatches = [...tableInnerHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows = rowMatches.map((rowMatch) => {
    const cellMatches = [...rowMatch[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)];
    return cellMatches.map((cellMatch) => {
      const cellHtml = cellMatch[1];
      const hrefMatch = cellHtml.match(/href="([^"]+)"/i);
      return {text: stripMarkup(cellHtml), html: cellHtml, href: hrefMatch?.[1] ?? null};
    });
  });
  if (rows.length === 0) {
    return null;
  }
  return {headers: rows[0].map((cell) => cell.text.toLowerCase()), rows: rows.slice(1)};
}

/**
 * Finds the intended GHES releases table among every <table> on the page,
 * rather than assuming it is the first one. A table only matches when its
 * header row contains all of `GHES_RELEASES_TABLE_REQUIRED_HEADERS`; any
 * earlier unrelated table (e.g. one without a "Supported" or "Release
 * notes" column) is skipped. If no table matches, an empty result is
 * returned so the caller's structural invariant check can fail closed.
 */
function parseHtmlTable(html) {
  const tableMatches = [...String(html).matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];
  for (const tableMatch of tableMatches) {
    const parsed = parseTableRows(tableMatch[1]);
    if (parsed && isGhesReleasesTableHeader(parsed.headers)) {
      return parsed;
    }
  }
  return {headers: [], rows: []};
}

function tableColumnIndex(headers, name) {
  return headers.findIndex((header) => header.includes(name));
}

/**
 * Parses the GHES "all releases" index table into per-version lifecycle
 * metadata (`versions`) plus one lifecycle candidate entry per version that
 * is currently tracked (the modeled baseline or a version newer than it).
 * Older, already-superseded versions are parsed for completeness but do not
 * generate review candidates, to keep daily signal focused.
 */
export function parseGhesReleaseIndex(raw, source) {
  const {headers, rows} = parseHtmlTable(raw);
  const versionIdx = tableColumnIndex(headers, "version");
  const candidateIdx = tableColumnIndex(headers, "candidate");
  const releaseIdx = tableColumnIndex(headers, "release");
  const closingIdx = tableColumnIndex(headers, "closing down");
  const supportedIdx = tableColumnIndex(headers, "supported");
  const releaseNotesIdx = tableColumnIndex(headers, "release notes");

  const versions = [];
  const entries = [];
  for (const row of rows) {
    const versionText = row[versionIdx]?.text.trim();
    if (versionIdx < 0 || !versionText || !/^\d+\.\d+$/.test(versionText)) {
      continue;
    }
    const candidateDate = candidateIdx >= 0 ? (row[candidateIdx]?.text.trim() || null) : null;
    const releaseDate = releaseIdx >= 0 ? (row[releaseIdx]?.text.trim() || null) : null;
    const closingDownDate = closingIdx >= 0 ? (row[closingIdx]?.text.trim() || null) : null;
    const supportedCellHtml = supportedIdx >= 0 ? (row[supportedIdx]?.html ?? "") : "";
    const supported = supportedIdx < 0
      ? null
      : !/not supported/i.test(supportedCellHtml) && /supported/i.test(supportedCellHtml);
    const releaseNotesHref = releaseNotesIdx >= 0 ? (row[releaseNotesIdx]?.href ?? null) : null;
    const releaseNotesUrl = releaseNotesHref
      ? new URL(releaseNotesHref, source.url).toString()
      : null;

    versions.push({
      version: versionText,
      candidateDate,
      releaseDate,
      closingDownDate,
      supported,
      releaseNotesUrl,
    });

    if (!isTrackedGhesVersion(versionText, source.ghesRelease)) {
      continue;
    }
    entries.push({
      id: `${source.url}#version-${versionText}`,
      sourceId: source.id,
      sourceLabel: source.label,
      sourceUrl: source.url,
      title: `GitHub Enterprise Server ${versionText} lifecycle status`,
      url: releaseNotesUrl ?? source.url,
      publishedAt: null,
      summary: `Candidate date: ${candidateDate ?? "unknown"}. Release date: ${
        releaseDate ?? "unknown"
      }. Closing down date: ${closingDownDate ?? "not listed"}. Supported: ${
        supported === null ? "unknown" : supported ? "yes" : "no"
      }.`,
      deployments: source.deployments ?? [],
      sourceVersion: versionText,
      ghesReleaseKind: GHES_RELEASE_KINDS.LIFECYCLE,
    });
  }

  // Structural invariant: the configured modeled baseline must always be
  // present in a successfully parsed releases table. If the page structure
  // changes (an unmatched table, a renamed/removed column, or any other
  // drift `parseHtmlTable` can't route around) this row set will silently
  // come back incomplete or empty. Rather than let a caller treat that as a
  // successful scan with zero discovery, fail closed here: this throws, is
  // caught as a per-source ingestion error, and keeps issue-backed state
  // from advancing so the next scheduled run retries.
  const modeledVersions = source.ghesRelease?.modeledVersions ?? [];
  const foundVersions = new Set(versions.map((entry) => entry.version));
  const missingModeledVersions = modeledVersions.filter(
    (version) => !foundVersions.has(version),
  );
  if (missingModeledVersions.length > 0) {
    throw new Error(
      `GHES release index at ${source.url} is missing expected modeled version(s): ${
        missingModeledVersions.join(", ")
      }. The releases table may be missing, restructured, or preceded by an unrelated table. Refusing to advance product-watch state.`,
    );
  }

  return {entries, versions};
}

/**
 * Builds the single "newly discovered version" candidate entry for a GHES
 * version found in the release index but not yet modeled in the catalog.
 * This entry always exists for a discovered version, even when its release
 * notes could not be retrieved, so an unresolved case is always represented
 * by a review issue and defaults to effective unavailable/unmodeled.
 */
export function buildVersionDiscoveredEntry(row, ghesRelease, sourceId, fetchError = null) {
  const fallbackUrl = row.releaseNotesUrl
    ?? ghesRelease.releaseNotesUrlTemplate.replace("{version}", row.version);
  const evidenceNote = fetchError
    ? `Release notes evidence could not be retrieved (${fetchError.message}). This version defaults to effective unavailable/unmodeled until a human reviews authoritative evidence.`
    : "Default posture: effective unavailable/unmodeled until a human reviews authoritative evidence and updates the catalog. This automation does not enable any application capability automatically.";
  return {
    id: `ghes-version-discovered:${row.version}`,
    sourceId,
    sourceLabel: "GitHub Enterprise Server all releases (discovered)",
    sourceUrl: fallbackUrl,
    title: `GitHub Enterprise Server ${row.version} discovered`,
    url: fallbackUrl,
    publishedAt: null,
    summary: `GitHub Enterprise Server ${row.version} was discovered in the all-releases index and is not yet modeled in this catalog. Candidate date: ${
      row.candidateDate ?? "unknown"
    }. Release date: ${row.releaseDate ?? "unknown"}. Closing down date: ${
      row.closingDownDate ?? "not listed"
    }. ${evidenceNote}`,
    deployments: ["ghes"],
    sourceVersion: row.version,
    ghesReleaseKind: GHES_RELEASE_KINDS.VERSION_DISCOVERED,
    discoveredVersion: true,
  };
}

function inferGhesReleaseKind(entry) {
  if (!entry.ghesVersion) {
    return null;
  }
  const versionMatch = entry.title.match(/\d+\.\d+\.(\d+)/);
  if (!versionMatch) {
    return null;
  }
  const isCandidate = /release candidate|\brc\s*\d*\b/i.test(`${entry.title} ${entry.summary}`);
  if (isCandidate) {
    return GHES_RELEASE_KINDS.FEATURE_CANDIDATE;
  }
  return Number(versionMatch[1]) === 0 ? GHES_RELEASE_KINDS.FEATURE_STABLE : GHES_RELEASE_KINDS.PATCH;
}

export function ingestSourceContent(source, raw) {
  let entries;
  let versions = null;
  if (source.kind === "rss") {
    entries = parseRss(raw, source);
  } else if (source.kind === "html-page") {
    entries = parseHtmlPage(raw, source);
  } else if (source.kind === "html-sections") {
    entries = parseHtmlSections(raw, source);
  } else if (source.kind === "ghes-release-index") {
    const parsed = parseGhesReleaseIndex(raw, source);
    entries = parsed.entries;
    versions = parsed.versions;
  } else {
    throw new Error(`Unsupported source kind: ${source.kind}`);
  }

  const baseline = toIsoDate(source.baselineReviewedThrough);
  const filtered = entries
    .filter((entry) => entry.title && entry.summary)
    .filter((entry) => !baseline || !entry.publishedAt || entry.publishedAt > baseline)
    .slice(0, source.maxEntries ?? Number.POSITIVE_INFINITY);
  filtered.versions = versions;
  return filtered;
}

export async function ingestConfiguredSources(config, fetchSource) {
  const settled = await Promise.allSettled(
    config.sources.map(async (source) => {
      const raw = await fetchSource(source);
      const mergedSource = {
        ...source,
        maxEntries: config.request.maxEntriesPerSource,
        ghesRelease: source.kind === "ghes-release-index" ? config.ghesRelease : undefined,
      };
      const entries = ingestSourceContent(mergedSource, raw);
      return { source, entries };
    }),
  );

  const sources = [];
  const errors = [];
  for (let index = 0; index < settled.length; index += 1) {
    const result = settled[index];
    const source = config.sources[index];
    if (result.status === "fulfilled") {
      sources.push({
        id: source.id,
        label: source.label,
        url: source.url,
        status: "ok",
        entryCount: result.value.entries.length,
        versions: result.value.entries.versions ?? null,
      });
    } else {
      const message = result.reason instanceof Error
        ? result.reason.message
        : String(result.reason);
      sources.push({
        id: source.id,
        label: source.label,
        url: source.url,
        status: "failed",
        entryCount: 0,
        error: message,
      });
      errors.push({ sourceId: source.id, message });
    }
  }

  const entries = settled.flatMap((result) =>
    result.status === "fulfilled" ? result.value.entries : []
  );
  return { entries, sources, errors };
}

function matchedValues(text, records, getPatterns = (record) => record.keywords ?? record.patterns ?? []) {
  return records
    .map((record) => ({
      record,
      patterns: getPatterns(record).filter((pattern) => text.includes(pattern.toLowerCase())),
    }))
    .filter(({patterns}) => patterns.length > 0);
}

function extractGhesVersion(text, entry) {
  if (entry.sourceVersion) {
    return entry.sourceVersion;
  }
  if (!/\b(?:ghes|github enterprise server)\b/i.test(text)) {
    return null;
  }
  const match = text.match(
    /(?:ghes|github enterprise server)[^\d]{0,20}(\d+\.\d+(?:\.\d+)?)/i,
  );
  return match?.[1] ?? null;
}

function normalizeEntry(entry) {
  const summary = normalizeWhitespace(entry.summary);
  const normalized = {
    ...entry,
    id: normalizeWhitespace(entry.id),
    title: normalizeWhitespace(entry.title),
    url: canonicalizeUrl(entry.url),
    summary,
    publishedAt: toIsoDate(entry.publishedAt),
  };
  const identity = `${normalized.sourceId}|${normalized.id || normalized.url}`;
  normalized.candidateKey = sha256(identity).slice(0, 24);
  normalized.fingerprint = sha256(JSON.stringify({
    sourceId: normalized.sourceId,
    id: normalized.id,
    title: normalized.title.toLowerCase(),
    url: normalized.url,
    publishedAt: normalized.publishedAt ?? DEFAULT_DATE,
    summary: normalized.summary.toLowerCase(),
  }));
  normalized.summaryTruncated = summary.length > MAX_EVIDENCE_CHARS;
  normalized.summary = normalized.summaryTruncated
    ? `${summary.slice(0, MAX_EVIDENCE_CHARS)}...`
    : summary;
  return normalized;
}

function compileAutoTriageRule(rule) {
  return {
    ...rule,
    titleRegexes: (rule.titlePatterns ?? []).map((pattern) => new RegExp(pattern, "i")),
  };
}

// Returns the first auto-triage rule that matches, or null. A rule matches when
// its optional sourceIds include the entry's source and either its GHES
// candidate types or one of its title patterns match.
export function matchAutoTriage(entry, ghesCandidateType, rules = []) {
  for (const rule of rules.map(compileAutoTriageRule)) {
    if (rule.sourceIds && !rule.sourceIds.includes(entry.sourceId)) {
      continue;
    }
    const typeMatch = Boolean(ghesCandidateType)
      && (rule.ghesCandidateTypes ?? []).includes(ghesCandidateType);
    const titleMatch = rule.titleRegexes.some((regex) => regex.test(entry.title));
    if (typeMatch || titleMatch) {
      return {id: rule.id, reason: rule.reason};
    }
  }
  return null;
}

function reviewHint(candidate) {
  if (candidate.unmodeledVersion) {
    return "Decide whether to model this GHES version: update the documentation baseline, version-specific sources, and capability facts.";
  }
  if (candidate.settingIds.length > 0) {
    return `Check the matched catalog settings (${candidate.settingIds.map((id) => `\`${id}\``).join(", ")}) for changed choices, availability, consequences, or sources.`;
  }
  if (candidate.impactSurfaces.every((surface) => surface === "documentation-only")) {
    return "No catalog setting matched. Close as **No impact** unless this changes availability, plans, deployments, GHES support, or a modeled policy.";
  }
  return `No catalog setting matched, but it touches ${candidate.impactSurfaces.join(", ")}. Decide whether an existing setting covers it or a new decision is needed.`;
}

export function classifyEntry(rawEntry, config) {
  const entry = normalizeEntry(rawEntry);
  const text = `${entry.title} ${entry.summary}`.toLowerCase();
  const productMatches = matchedValues(text, config.products);
  const domainMatches = matchedValues(text, config.domains);
  const settings = [];
  const matchedRules = [];

  for (const {record: domain, patterns} of domainMatches) {
    matchedRules.push(...patterns.map((pattern) => `domain:${domain.id}:${pattern}`));
    for (const setting of domain.settings) {
      const settingPatterns = setting.keywords.filter((pattern) =>
        text.includes(pattern.toLowerCase())
      );
      if (settingPatterns.length > 0) {
        settings.push(setting.id);
        matchedRules.push(
          ...settingPatterns.map((pattern) => `setting:${setting.id}:${pattern}`),
        );
      }
    }
  }
  for (const {record: product, patterns} of productMatches) {
    matchedRules.push(...patterns.map((pattern) => `product:${product.id}:${pattern}`));
  }

  const changeTypeMatches = matchedValues(text, config.changeTypes);
  const changeTypes = changeTypeMatches.length > 0
    ? changeTypeMatches.map(({record}) => record.id)
    : ["documentation-clarification"];
  for (const {record, patterns} of changeTypeMatches) {
    matchedRules.push(...patterns.map((pattern) => `change:${record.id}:${pattern}`));
  }

  const releaseStageMatch = matchedValues(text, config.releaseStages)[0];
  const releaseStage = releaseStageMatch?.record.id ?? "unspecified";
  if (releaseStageMatch) {
    matchedRules.push(
      ...releaseStageMatch.patterns.map(
        (pattern) => `release-stage:${releaseStage}:${pattern}`,
      ),
    );
  }

  const configuredDeployments = new Set(entry.deployments);
  const deploymentMatches = Object.entries(config.deploymentKeywords)
    .filter(([, patterns]) => patterns.some((pattern) => text.includes(pattern)))
    .map(([deployment]) => deployment);
  const deployments = deploymentMatches.length > 0
    ? deploymentMatches.filter((deployment) => configuredDeployments.has(deployment))
    : [...configuredDeployments];

  const plans = Object.entries(config.planKeywords)
    .filter(([, patterns]) => patterns.some((pattern) => text.includes(pattern)))
    .map(([plan]) => plan);
  const impactSurfaces = matchedValues(text, config.impactSurfaces)
    .map(({record}) => record.id);
  if (impactSurfaces.length === 0) {
    impactSurfaces.push("documentation-only");
  }

  const ghesVersion = extractGhesVersion(text, entry);
  const ghesCandidateType = entry.ghesReleaseKind ?? inferGhesReleaseKind({...entry, ghesVersion});
  const unmodeledVersion = Boolean(entry.discoveredVersion);
  if (ghesCandidateType) {
    matchedRules.push(`ghes-candidate-type:${ghesCandidateType}`);
  }
  const allChangeTypes = ghesCandidateType ? [ghesCandidateType, ...changeTypes] : changeTypes;
  const autoTriage = matchAutoTriage(entry, ghesCandidateType, config.autoTriage);
  if (autoTriage) {
    matchedRules.push(`auto-triage:${autoTriage.id}`);
  }
  const relevant = domainMatches.length > 0 || productMatches.length > 0 || Boolean(ghesCandidateType);
  const confidence = settings.length > 0 && changeTypeMatches.length > 0
    ? "high"
    : relevant
      ? "medium"
      : "low";

  return {
    ...entry,
    relevant,
    products: productMatches.map(({record}) => record.label),
    domains: domainMatches.map(({record}) => record.label),
    settingIds: [...new Set(settings)].sort(),
    changeTypes: [...new Set(allChangeTypes)],
    releaseStage,
    versionSpecific: Boolean(ghesVersion),
    ghesVersion,
    ghesCandidateType,
    unmodeledVersion,
    deployments: [...new Set(deployments)],
    plans: [...new Set(plans)],
    impactSurfaces: [...new Set(impactSurfaces)],
    confidence,
    autoTriage,
    matchedRules: [...new Set(matchedRules)].sort(),
  };
}

export function buildCandidates(entries, config) {
  return entries
    .map((entry) => classifyEntry(entry, config))
    .filter((candidate) => candidate.relevant)
    .sort((left, right) => {
      const dateCompare = (left.publishedAt ?? DEFAULT_DATE)
        .localeCompare(right.publishedAt ?? DEFAULT_DATE);
      return dateCompare || left.title.localeCompare(right.title);
    });
}

export function validateConfig(config) {
  const schemaVersion = config?.schemaVersion;
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    throw new Error(`Unsupported product-watch schemaVersion: ${schemaVersion}`);
  }
  if (
    !Number.isInteger(config.state.maxFingerprints)
    || config.state.maxFingerprints < 1
    || config.state.maxFingerprints > 700
  ) {
    throw new Error("state.maxFingerprints must be an integer between 1 and 700");
  }
  for (const field of ["state", "request", "sources", "products", "domains", "changeTypes"]) {
    if (!config[field]) {
      throw new Error(`Missing product-watch config field: ${field}`);
    }
  }
  const sourceIds = new Set();
  for (const source of config.sources) {
    if (!source.id || !source.url || !source.kind || sourceIds.has(source.id)) {
      throw new Error(`Invalid or duplicate source definition: ${source.id ?? "<missing>"}`);
    }
    sourceIds.add(source.id);
  }
  if (config.autoTriage !== undefined) {
    if (!Array.isArray(config.autoTriage)) {
      throw new Error("autoTriage must be an array of rules");
    }
    const ruleIds = new Set();
    for (const rule of config.autoTriage) {
      if (!rule.id || !rule.reason || ruleIds.has(rule.id)) {
        throw new Error(`Invalid or duplicate autoTriage rule: ${rule.id ?? "<missing>"}`);
      }
      ruleIds.add(rule.id);
      if ((rule.titlePatterns ?? []).length === 0 && (rule.ghesCandidateTypes ?? []).length === 0) {
        throw new Error(`autoTriage rule ${rule.id} needs titlePatterns or ghesCandidateTypes`);
      }
      for (const sourceId of rule.sourceIds ?? []) {
        if (!sourceIds.has(sourceId)) {
          throw new Error(`autoTriage rule ${rule.id} references unknown source ${sourceId}`);
        }
      }
      for (const type of rule.ghesCandidateTypes ?? []) {
        if (!Object.values(GHES_RELEASE_KINDS).includes(type)) {
          throw new Error(`autoTriage rule ${rule.id} references unknown GHES candidate type ${type}`);
        }
      }
      for (const pattern of rule.titlePatterns ?? []) {
        try {
          new RegExp(pattern, "i");
        } catch (error) {
          throw new Error(`autoTriage rule ${rule.id} has an invalid title pattern: ${pattern}`, {cause: error});
        }
      }
    }
  }

  if (schemaVersion === 2) {
    const ghesRelease = config.ghesRelease;
    if (!ghesRelease) {
      throw new Error("schemaVersion 2 requires a ghesRelease configuration block");
    }
    if (!Array.isArray(ghesRelease.modeledVersions) || ghesRelease.modeledVersions.length === 0) {
      throw new Error("ghesRelease.modeledVersions must be a non-empty array");
    }
    for (const version of ghesRelease.modeledVersions) {
      if (!/^\d+\.\d+$/.test(version)) {
        throw new Error(`ghesRelease.modeledVersions entries must be "major.minor": ${version}`);
      }
    }
    if (!ghesRelease.indexSourceId || !sourceIds.has(ghesRelease.indexSourceId)) {
      throw new Error("ghesRelease.indexSourceId must reference a configured source");
    }
    if (!ghesRelease.releaseNotesUrlTemplate?.includes("{version}")) {
      throw new Error("ghesRelease.releaseNotesUrlTemplate must contain a {version} placeholder");
    }
    if (!Array.isArray(ghesRelease.allowedHosts) || ghesRelease.allowedHosts.length === 0) {
      throw new Error("ghesRelease.allowedHosts must be a non-empty array");
    }
    if (!ghesRelease.allowedPathPrefix) {
      throw new Error("ghesRelease.allowedPathPrefix is required");
    }
    // Defense in depth: every statically configured GHES-versioned source
    // (the release index and any per-version release-notes source) must
    // already live within the same authoritative allow-list that gates
    // dynamically discovered version URLs.
    for (const source of config.sources) {
      if (source.kind === "ghes-release-index" || (source.kind === "html-sections" && source.version)) {
        assertAllowedDocsUrl(source.url, ghesRelease);
      }
    }
    const templateUrl = ghesRelease.releaseNotesUrlTemplate.replace(
      "{version}",
      ghesRelease.modeledVersions[0],
    );
    assertAllowedDocsUrl(templateUrl, ghesRelease);
  }

  return config;
}

export function parseIssueMarkers(body = "") {
  return {
    candidateKey: body.match(/<!-- product-watch:key:([a-f0-9]+) -->/)?.[1] ?? null,
    fingerprint: body.match(/<!-- product-watch:fingerprint:([a-f0-9]+) -->/)?.[1] ?? null,
  };
}

export function planIssueActions(candidates, issues, knownFingerprints = []) {
  const known = new Set(knownFingerprints);
  const issuesByKey = new Map(
    issues
      .map((issue) => ({issue, markers: parseIssueMarkers(issue.body)}))
      .filter(({markers}) => markers.candidateKey)
      .map(({issue, markers}) => [markers.candidateKey, {issue, markers}]),
  );

  return candidates.map((candidate) => {
    const existing = issuesByKey.get(candidate.candidateKey);
    if (candidate.autoTriage) {
      return {type: "skip", reason: "auto-triaged", candidate, issue: existing?.issue ?? null};
    }
    if (existing?.markers.fingerprint === candidate.fingerprint) {
      return {type: "skip", reason: "existing-issue", candidate, issue: existing.issue};
    }
    if (!existing && known.has(candidate.fingerprint)) {
      return {type: "skip", reason: "state-fingerprint", candidate, issue: null};
    }
    if (existing) {
      return {type: "update", candidate, issue: existing.issue};
    }
    return {type: "create", candidate, issue: null};
  });
}

function list(values, empty = "None identified") {
  return values.length > 0 ? values.join(", ") : empty;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function readCheckedDispositions(existingBody, notesMarker) {
  const start = existingBody.indexOf("## Human disposition");
  const end = existingBody.indexOf(notesMarker, start);
  if (start < 0 || end < 0) {
    return new Set();
  }
  const section = existingBody.slice(start, end);
  return new Set(
    DISPOSITIONS.filter((disposition) =>
      new RegExp(`^- \\[[xX]\\] ${escapeRegExp(disposition)}\\s*$`, "m").test(section)
    ),
  );
}

export function renderIssueBody(candidate, existingBody = "") {
  const notesMarker = "<!-- product-watch:human-notes -->";
  const checkedDispositions = readCheckedDispositions(existingBody, notesMarker);
  const existingNotesIndex = existingBody.indexOf(notesMarker);
  const existingNotes = existingNotesIndex >= 0
    ? existingBody
      .slice(existingNotesIndex + notesMarker.length)
      .replace(/^\s*## Human notes\s*/i, "")
      .replace(
        /^_Add reviewer notes below this line; product-watch updates preserve this section\._\s*/i,
        "",
      )
      .trim()
    : "";
  const publication = candidate.publishedAt ?? "No publication date exposed by source";
  const retrieved = candidate.retrievedAt ?? "Recorded in the product-watch report";
  const unmodeledCallout = candidate.unmodeledVersion
    ? `\n> **Not yet modeled.** GitHub Enterprise Server ${
      candidate.ghesVersion ?? "this version"
    } is not present in the current catalog model. Default posture is effective **unavailable/unmodeled** until a human reviews authoritative evidence and updates the catalog. This automation never enables an application capability automatically.\n`
    : "";

  return `<!-- product-watch:key:${candidate.candidateKey} -->
<!-- product-watch:fingerprint:${candidate.fingerprint} -->
<!-- product-watch:managed -->
# Product-change review

> This is a deterministic review candidate. The automation does not edit catalog, recommendation, persistence, scoring, or application code.
${unmodeledCallout}
## Source evidence

| Field | Value |
| --- | --- |
| Source | ${candidate.sourceLabel} |
| Entry | [${candidate.title}](${candidate.url}) |
| Published or updated | ${publication} |
| Retrieved | ${retrieved} |
| Fingerprint | \`${candidate.fingerprint}\` |

${candidate.summary}
${candidate.summaryTruncated ? "\n\n_Evidence excerpt truncated; use the source link and report artifact for the complete normalized entry._" : ""}

## Suspected impact

| Field | Classification |
| --- | --- |
| Products | ${list(candidate.products)} |
| Catalog domains | ${list(candidate.domains)} |
| Catalog setting IDs | ${list(candidate.settingIds.map((id) => `\`${id}\``))} |
| Change types | ${list(candidate.changeTypes)} |
| GHES candidate type | ${candidate.ghesCandidateType ? GHES_CANDIDATE_LABELS[candidate.ghesCandidateType] ?? candidate.ghesCandidateType : "N/A"} |
| Release stage | ${candidate.releaseStage} |
| Version-specific | ${candidate.versionSpecific ? `Yes${candidate.ghesVersion ? ` — GHES ${candidate.ghesVersion}` : ""}` : "No"} |
| Modeled version | ${candidate.versionSpecific ? (candidate.unmodeledVersion ? "No — unmodeled" : "Yes") : "N/A"} |
| Deployments | ${list(candidate.deployments)} |
| Product plans | ${list(candidate.plans)} |
| Possible catalog surfaces | ${list(candidate.impactSurfaces)} |
| Confidence | ${candidate.confidence} |

<details>
<summary>Matched deterministic rules</summary>

${candidate.matchedRules.map((rule) => `- \`${rule}\``).join("\n") || "- No explicit rule match"}
</details>

## Human disposition

**Review hint:** ${reviewHint(candidate)}

Select one disposition and record supporting notes:

${DISPOSITIONS.map(
    (disposition) => `- [${checkedDispositions.has(disposition) ? "x" : " "}] ${disposition}`,
  ).join("\n")}

Review whether this changes applicability, recommendation logic, choices, API or automation mapping, scoring or effort metadata, or documentation only. Close the issue once disposition and any follow-up issue or pull request are linked.

${notesMarker}
## Human notes

${existingNotes || "_Add reviewer notes below this line; product-watch updates preserve this section._"}
`;
}

export function renderReportMarkdown(report) {
  const actionCounts = Object.groupBy(
    report.actions ?? [],
    (action) => action.type,
  );
  const count = (type) => actionCounts[type]?.length ?? 0;
  const lines = [
    "# GitHub product watch",
    "",
    `**Status:** ${report.status}`,
    `**Dry run:** ${report.dryRun ? "yes" : "no"}`,
    `**Retrieved:** ${report.retrievedAt}`,
    "",
    `Sources: ${report.sources.filter((source) => source.status === "ok").length}/${report.sources.length} successful`,
    `Candidates: ${report.candidateCount}`,
    `Actions: ${count("create")} create, ${count("update")} update, ${count("skip")} skip`,
  ];
  const autoTriaged = (report.actions ?? []).filter((action) => action.reason === "auto-triaged");
  if (autoTriaged.length > 0) {
    lines.push(
      "",
      `## Auto-triaged (${autoTriaged.length})`,
      "",
      "These entries matched a no-impact rule in `autoTriage` and did not create, update, or reopen an issue.",
      "",
      ...autoTriaged.map((action) => `- \`${action.autoTriageRule}\` — ${action.title}`),
    );
  }
  if (report.errors.length > 0) {
    lines.push("", "## Source failures", "");
    lines.push(...report.errors.map((error) => `- **${error.sourceId}:** ${error.message}`));
  }
  return `${lines.join("\n")}\n`;
}
