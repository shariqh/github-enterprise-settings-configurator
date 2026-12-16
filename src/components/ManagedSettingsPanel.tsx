import { governanceLesson } from "../governanceTraining"
import {
  MANAGED_SETTINGS_BUILDER_REPO_URL,
  MANAGED_SETTINGS_DEPLOY_URL,
  MANAGED_SETTINGS_REFERENCE_URL,
  buildManagedSettingsBuilderLink,
  canDownloadManagedSettings,
  formatAssignment,
  serializeManagedSettingsDraft,
} from "../logic/managedSettingsHandoff"
import type { ManagedSettingsHandoff, ManagedSettingsItem, ManagedSettingsItemStatus } from "../logic/managedSettingsHandoff"

interface ManagedSettingsPanelProps {
  handoff: ManagedSettingsHandoff
  onDownload: () => void
}

const groups: { status: ManagedSettingsItemStatus; title: string; detail: (item: ManagedSettingsItem) => string }[] = [
  {
    status: "mapped",
    title: "Written to the draft",
    detail: (item) => item.assignments.map(formatAssignment).join(", "),
  },
  {
    status: "unmanaged-by-choice",
    title: "Left to users (keys omitted)",
    detail: (item) => item.note ?? "",
  },
  {
    status: "needs-builder-input",
    title: "Needs values in the builder",
    detail: (item) => `${item.path ? `${item.path}: ` : ""}${item.note ?? ""}`,
  },
  {
    status: "awaiting-review",
    title: "Awaiting review (not written)",
    detail: () => "Review this decision before it can be written to the draft.",
  },
]

const training = governanceLesson("managedSettings")

export function ManagedSettingsPanel({ handoff, onDownload }: ManagedSettingsPanelProps) {
  const { availability } = handoff
  const downloadable = canDownloadManagedSettings(handoff)
  const builderLink = buildManagedSettingsBuilderLink(handoff)

  return (
    <section className="review-section managed-settings" aria-labelledby="managed-settings-heading">
      <header>
        <div>
          <h2 id="managed-settings-heading">Copilot managed-settings draft</h2>
          <p>
            Decisions that map to keys in Copilot's <code>managed-settings.json</code>. The draft is for administrator
            review. It is not applied and is not observed tenant state.{" "}
            <a href={MANAGED_SETTINGS_REFERENCE_URL} rel="noreferrer" target="_blank">Key reference</a>
          </p>
        </div>
      </header>

      {availability.status === "unsupported-deployment" && (
        <p className="managed-settings__notice" role="note">
          {availability.reason}{" "}
          <a href={availability.docsUrl} rel="noreferrer" target="_blank">Read the GHES Copilot docs</a>
        </p>
      )}
      {availability.status === "no-copilot" && <p className="empty-state">{availability.reason}</p>}

      {availability.status === "available" && (
        <>
          <p className="managed-settings__notice" role="note">
            {availability.deliveryNote}{" "}
            <a href={MANAGED_SETTINGS_DEPLOY_URL} rel="noreferrer" target="_blank">Deployment guide</a>
          </p>
          <p>Learn more (community training): <a href={training.url} rel="noreferrer" target="_blank">{training.label}</a></p>
          {groups.map((group) => {
            const items = handoff.items.filter((item) => item.status === group.status)
            if (items.length === 0) return null
            return (
              <details className="review-disclosure" key={group.status} open={group.status !== "unmanaged-by-choice"}>
                <summary>{group.title} · {items.length}</summary>
                <ul className="review-result-list">
                  {items.map((item) => (
                    <li key={item.settingId}>
                      <span>
                        <strong>{item.title}</strong>
                        <small>{item.choiceLabel} · <code>{item.settingId}</code></small>
                      </span>
                      <span>{group.status === "mapped" ? <code>{group.detail(item)}</code> : group.detail(item)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )
          })}
          {handoff.configuredElsewhere.length > 0 && (
            <details className="review-disclosure">
              <summary>Configured elsewhere · {handoff.configuredElsewhere.length}</summary>
              <ul className="review-result-list">
                {handoff.configuredElsewhere.map((item) => (
                  <li key={item.settingId}>
                    <span>
                      <strong>{item.title}</strong>
                      <small><code>{item.settingId}</code></small>
                    </span>
                    <span>{item.applyMethod}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {handoff.isEmpty ? (
            <p className="empty-state">No reviewed decision writes a managed setting yet, so there is no draft file.</p>
          ) : (
            <pre aria-label="Draft managed-settings.json" className="managed-settings__draft" tabIndex={0}>
              <code>{serializeManagedSettingsDraft(handoff)}</code>
            </pre>
          )}
        </>
      )}

      <div className="managed-settings__actions">
        {builderLink ? (
          <a
            aria-describedby="managed-settings-builder-note"
            className="button button--primary"
            href={builderLink}
            rel="noreferrer"
            target="_blank"
          >
            Open in the managed-settings builder
          </a>
        ) : (
          <button aria-describedby="managed-settings-download-note" className="button button--primary" disabled type="button">
            Open in the managed-settings builder
          </button>
        )}
        <button
          aria-describedby="managed-settings-download-note"
          className="button button--secondary"
          disabled={!downloadable}
          onClick={onDownload}
          type="button"
        >
          Download draft managed-settings.json
        </button>
        <small id="managed-settings-download-note">
          {downloadable
            ? "Draft for administrator review. Not applied, not observed tenant state."
            : "Unavailable until a reviewed decision writes a managed setting for a supported target."}
        </small>
      </div>
      {builderLink && (
        <p className="managed-settings__builder-note" id="managed-settings-builder-note">
          Opens{" "}
          <a href={MANAGED_SETTINGS_BUILDER_REPO_URL} rel="noreferrer" target="_blank">Shaker Gilbert's community builder</a>
          {" "}(not a GitHub product) with this draft, where overrides and builder-only values are set. The draft travels in
          the URL fragment, which browsers don't send to the server. To import a file there instead, use the downloaded
          managed-settings.json, not the desired-state contract.
        </p>
      )}
    </section>
  )
}
