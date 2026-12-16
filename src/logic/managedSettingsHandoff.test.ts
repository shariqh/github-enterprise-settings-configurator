import { describe, expect, it } from "vitest"
import { catalog } from "../catalog"
import { exportObject } from "./export"
import { defaultIntent } from "./intent"
import { buildManagedSettingsHandoff } from "./managedSettingsHandoff"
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

  it("lists users-decide choices without writing keys, leaving an empty draft", () => {
    const selections = Object.fromEntries(mappedIds.map((id) => [id, "users-decide"]))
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
})
