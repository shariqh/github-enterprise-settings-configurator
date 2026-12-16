import { resolveProfile } from "./capabilities"
import { getDecisionReviewStatus } from "./readiness"
import type {
  ManagedSettingsAssignment,
  ManagedSettingsValue,
  Plan,
  RecommendedSetting,
} from "../types"

export const MANAGED_SETTINGS_REFERENCE_URL =
  "https://docs.github.com/en/enterprise-cloud@latest/copilot/reference/enterprise-administrators/enterprise-managed-settings"
export const MANAGED_SETTINGS_DEPLOY_URL =
  "https://docs.github.com/en/enterprise-cloud@latest/copilot/how-tos/administer-copilot/manage-for-enterprise/use-managed-settings/deploy-managed-settings"
export const GHES_COPILOT_DOCS_URL =
  "https://docs.github.com/en/enterprise-server@3.23/copilot/copilot-on-ghes/about-copilot-on-ghes"

export type ManagedSettingsAvailability =
  | { status: "available"; deliveryNote: string }
  | { status: "unsupported-deployment"; reason: string; docsUrl: string }
  | { status: "no-copilot"; reason: string }

export type ManagedSettingsItemStatus =
  | "mapped"
  | "unmanaged-by-choice"
  | "needs-builder-input"
  | "awaiting-review"

export interface ManagedSettingsItem {
  settingId: string
  title: string
  choiceId: string
  choiceLabel: string
  status: ManagedSettingsItemStatus
  assignments: ManagedSettingsAssignment[]
  note?: string
  path?: string
}

export interface ManagedSettingsConfiguredElsewhere {
  settingId: string
  title: string
  applyMethod: string
}

export type ManagedSettingsDocument = { [key: string]: ManagedSettingsValue }

export interface ManagedSettingsHandoff {
  availability: ManagedSettingsAvailability
  /** Draft managed-settings.json content built only from reviewed, mapped decisions. */
  draft: ManagedSettingsDocument
  isEmpty: boolean
  items: ManagedSettingsItem[]
  configuredElsewhere: ManagedSettingsConfiguredElsewhere[]
}

export const managedSettingsAvailability = (plan: Plan): ManagedSettingsAvailability => {
  const { profile } = plan
  if (profile.deployment === "ghes") {
    return {
      status: "unsupported-deployment",
      reason: "GitHub Enterprise Server does not support Copilot managed settings. Policies and managed settings for Copilot on GHES are configured on the companion GitHub.com or GHE.com enterprise account.",
      docsUrl: GHES_COPILOT_DOCS_URL,
    }
  }
  if (!resolveProfile(profile).capabilities.has("copilot-business")) {
    return {
      status: "no-copilot",
      reason: "The target profile has no confirmed, supported Copilot plan, so no managed-settings decisions apply.",
    }
  }
  return {
    status: "available",
    deliveryNote: profile.basePlan === "enterprise"
      ? "Deliver through the enterprise's .github-private repository (server-managed), MDM, or a managed file."
      : "Server-managed delivery needs an enterprise account; without one, deliver through MDM or a managed file.",
  }
}

const isRecord = (value: unknown): value is ManagedSettingsDocument =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const assign = (document: ManagedSettingsDocument, path: string, value: ManagedSettingsValue): void => {
  const keys = path.split(".")
  let cursor = document
  for (const key of keys.slice(0, -1)) {
    const next = cursor[key]
    if (!isRecord(next)) cursor[key] = {}
    cursor = cursor[key] as ManagedSettingsDocument
  }
  cursor[keys[keys.length - 1]] = value
}

const isCopilotGovernance = (item: RecommendedSetting) => item.setting.domain === "Copilot governance"

/**
 * Translates the applicable plan into a managed-settings.json draft. Only reviewed
 * (or profile-derived) decisions are written; unreviewed ones are listed as awaiting
 * review so an unanswered question never looks like applied policy.
 */
export const buildManagedSettingsHandoff = (
  plan: Plan,
  settings: RecommendedSetting[],
  reviewedSettingIds: readonly string[] = [],
): ManagedSettingsHandoff => {
  const availability = managedSettingsAvailability(plan)
  if (availability.status !== "available") {
    return { availability, draft: {}, isEmpty: true, items: [], configuredElsewhere: [] }
  }

  const reviewedIds = new Set(reviewedSettingIds)
  const draft: ManagedSettingsDocument = {}
  const items: ManagedSettingsItem[] = []
  const configuredElsewhere: ManagedSettingsConfiguredElsewhere[] = []

  for (const item of settings) {
    const { setting, selected } = item
    const outcome = setting.managedSettings?.[selected]
    if (!outcome) {
      if (!setting.managedSettings && isCopilotGovernance(item)) {
        configuredElsewhere.push({ settingId: setting.id, title: setting.title, applyMethod: setting.applyMethod })
      }
      continue
    }

    const base = {
      settingId: setting.id,
      title: setting.title,
      choiceId: selected,
      choiceLabel: setting.choices.find((choice) => choice.id === selected)?.label ?? selected,
    }

    if (getDecisionReviewStatus(item, reviewedIds) === "not-reviewed") {
      items.push({ ...base, status: "awaiting-review", assignments: [] })
      continue
    }

    if (outcome.kind === "set") {
      for (const assignment of outcome.assignments) assign(draft, assignment.path, assignment.value)
      items.push({ ...base, status: "mapped", assignments: outcome.assignments })
    } else if (outcome.kind === "unmanaged") {
      items.push({ ...base, status: "unmanaged-by-choice", assignments: [], note: outcome.note })
    } else {
      items.push({ ...base, status: "needs-builder-input", assignments: [], note: outcome.note, path: outcome.path })
    }
  }

  return {
    availability,
    draft,
    isEmpty: Object.keys(draft).length === 0,
    items,
    configuredElsewhere,
  }
}
