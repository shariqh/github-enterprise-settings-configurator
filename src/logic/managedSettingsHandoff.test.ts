import { describe, expect, it } from "vitest"
import { catalog } from "../catalog"
import { buildMarkdown, exportObject } from "./export"
import { defaultIntent } from "./intent"
import {
  MANAGED_SETTINGS_BUILDER_URL,
  buildManagedSettingsBuilderLink,
  buildManagedSettingsHandoff,
  canDownloadManagedSettings,
  serializeManagedSettingsDraft,
} from "./managedSettingsHandoff"
import { defaultProfile } from "./profile"
import { getRecommendedSettings } from "./recommendations"
import type { Plan, Profile } from "../types"

const copilotPlan = (
  selections: Record<string, string> = {},
  profile: Partial<Profile> = {},
): Plan => ({
  profile: {
    ...defaultProfile,
    ...profile,
    licensedProducts: { ...defaultProfile.licensedProducts, copilot: "business", ...profile.licensedProducts },
  },
  intent: defaultIntent,
  priorities: [],
  selections,
})

const mappedIds = catalog.filter((setting) => setting.managedSettings).map((setting) => setting.id)

const handoffFor = (plan: Plan, reviewed: string[] = mappedIds) =>
  buildManagedSettingsHandoff(plan, getRecommendedSettings(plan), reviewed)

describe("managed-settings handoff", () => {
  it("writes reviewed recommendations as plain managed-settings values", () => {
    const handoff = handoffFor(copilotPlan())

    expect(handoff.availability.status).toBe("available")
    expect(handoff.draft).toEqual({
      permissions: { disableBypassPermissionsMode: "disable" },
      features: { computerUse: false, browserUse: false },
      sandbox: { enabled: true },
    })
    expect(handoff.isEmpty).toBe(false)
  })

  it("keeps an explicit selection, including nested sandbox values", () => {
    const handoff = handoffFor(copilotPlan({ "copilot-local-sandbox": "mandatory" }))

    expect(handoff.draft.sandbox).toEqual({ enabled: true, failIfUnavailable: true, allowBypass: false })
  })

  it("does not emit unreviewed decisions", () => {
    const handoff = handoffFor(copilotPlan(), ["copilot-computer-use"])

    expect(handoff.draft).toEqual({ features: { computerUse: false } })
    expect(handoff.items.filter((item) => item.status === "awaiting-review").map((item) => item.settingId))
      .toEqual(expect.arrayContaining(["copilot-agent-bypass-mode", "copilot-browser-use", "copilot-local-sandbox"]))
  })

  it("lists allowlists that need builder input without writing them, but writes an explicit empty lockdown", () => {
    const curated = handoffFor(copilotPlan())
    expect(curated.items.filter((item) => item.status === "needs-builder-input").map((item) => item.path).sort())
      .toEqual(["allowedMcpServers", "strictKnownMarketplaces"])
    expect(curated.draft).not.toHaveProperty("allowedMcpServers")
    expect(curated.draft).not.toHaveProperty("strictKnownMarketplaces")

    const lockdown = handoffFor(copilotPlan({ "copilot-mcp-server-posture": "built-in-only", "copilot-plugin-marketplaces": "lockdown" }))
    expect(lockdown.draft).toMatchObject({ allowedMcpServers: [], strictKnownMarketplaces: [] })
  })

  it("lists unmanaged choices without writing keys, leaving an empty draft", () => {
    const selections = Object.fromEntries(catalog.filter((setting) => setting.managedSettings)
      .map((setting) => [setting.id, setting.choices[setting.choices.length - 1].id]))
    const handoff = handoffFor(copilotPlan(selections))

    expect(handoff.draft).toEqual({})
    expect(handoff.isEmpty).toBe(true)
    expect(handoff.items.every((item) => item.status === "unmanaged-by-choice")).toBe(true)
  })

  it("lists unmapped Copilot governance decisions as configured elsewhere", () => {
    const handoff = handoffFor(copilotPlan())

    expect(handoff.configuredElsewhere.map((item) => item.settingId)).toContain("copilot-model-policy")
    expect(handoff.items.map((item) => item.settingId)).not.toContain("copilot-model-policy")
  })

  it("reports GHES as unsupported with a docs link instead of producing a draft", () => {
    const plan: Plan = { ...copilotPlan(), profile: { ...defaultProfile, deployment: "ghes", accountModel: "instance" } }
    const handoff = buildManagedSettingsHandoff(plan, getRecommendedSettings(plan), mappedIds)

    expect(handoff.availability).toMatchObject({
      status: "unsupported-deployment",
      docsUrl: expect.stringContaining("enterprise-server@"),
    })
    expect(handoff.draft).toEqual({})
    expect(handoff.items).toEqual([])
  })

  it("reports profiles without Copilot as not applicable", () => {
    const plan: Plan = { ...copilotPlan(), profile: defaultProfile }
    expect(handoffFor(plan).availability.status).toBe("no-copilot")
  })

  it("notes the delivery constraint for Team-plan Copilot Business", () => {
    const handoff = handoffFor(copilotPlan({}, { basePlan: "team" }))
    expect(handoff.availability).toMatchObject({ status: "available", deliveryNote: expect.stringContaining("MDM") })
  })

  it("is included in the JSON export from reviewed decisions only", () => {
    const plan = copilotPlan()
    const result = exportObject(plan, getRecommendedSettings(plan), ["copilot-browser-use"])

    expect(result.managedSettingsHandoff.draft).toEqual({ features: { browserUse: false } })
    expect(result.managedSettingsHandoff.purpose).toContain("Not applied")
  })

  it("serializes a downloadable draft only for supported, non-empty handoffs", () => {
    const handoff = handoffFor(copilotPlan())
    expect(canDownloadManagedSettings(handoff)).toBe(true)
    expect(JSON.parse(serializeManagedSettingsDraft(handoff))).toEqual(handoff.draft)

    const unreviewed = handoffFor(copilotPlan(), [])
    expect(unreviewed.isEmpty).toBe(true)
    expect(canDownloadManagedSettings(unreviewed)).toBe(false)
  })

  it("adds a Markdown section that keeps awaiting-review decisions out of the draft file", () => {
    const plan = copilotPlan()
    const markdown = buildMarkdown(plan, getRecommendedSettings(plan), ["copilot-computer-use"])
    const section = markdown.slice(markdown.indexOf("## Copilot managed-settings draft"), markdown.indexOf("## Excluded"))

    expect(section).toContain("not applied and is not observed tenant state")
    expect(section).toContain("`features.computerUse = false`")
    expect(section).toMatch(/### Awaiting review \(not written\)\n- \*\*.+copilot-browser-use/s)
    expect(section).toContain('"computerUse": false')
    expect(section).not.toContain('"browserUse"')
  })

  it("explains in Markdown why GHES has no draft", () => {
    const plan: Plan = { ...copilotPlan(), profile: { ...defaultProfile, deployment: "ghes", accountModel: "instance" } }
    const markdown = buildMarkdown(plan, getRecommendedSettings(plan))

    expect(markdown).toContain("- Not available: GitHub Enterprise Server does not support Copilot managed settings.")
    expect(markdown).toContain("enterprise-server@3.23/copilot/copilot-on-ghes")
  })

  it("deep-links the reviewed draft into the builder as a plain base64url fragment token", () => {
    const decode = (link: string) => {
      const token = link.split("#config=")[1]
      expect(token).toMatch(/^j\.[A-Za-z0-9_-]+$/)
      const binary = atob(token.slice(2).replace(/-/g, "+").replace(/_/g, "/"))
      return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0))))
    }
    const handoff = handoffFor(copilotPlan({ "copilot-local-sandbox": "mandatory" }))
    const link = buildManagedSettingsBuilderLink(handoff)

    expect(link?.startsWith(`${MANAGED_SETTINGS_BUILDER_URL}#config=j.`)).toBe(true)
    expect(decode(link ?? "")).toEqual(handoff.draft)
    expect(decode(buildManagedSettingsBuilderLink({ ...handoff, draft: { note: "café ✓" } }) ?? "")).toEqual({ note: "café ✓" })
  })

  it("never links an empty or unsupported draft", () => {
    expect(buildManagedSettingsBuilderLink(handoffFor(copilotPlan(), []))).toBeNull()
    const ghes: Plan = { ...copilotPlan(), profile: { ...defaultProfile, deployment: "ghes", accountModel: "instance" } }
    expect(buildManagedSettingsBuilderLink(handoffFor(ghes))).toBeNull()
  })
})
