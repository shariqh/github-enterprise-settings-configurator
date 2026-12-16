export const governanceTrainingRepo = "beardofedu/awesome-copilot-governance"
export const governanceTrainingRef = "3159e47be4ddcafe9e2e56a6e2d365f1e0c2aa0d"

export const governanceLessons = {
  policyScope: { path: "enterprise-org-policies", label: "Enterprise and organization policies" },
  content: { path: "content-controls", label: "Content and suggestion controls" },
  models: { path: "model-data-governance", label: "Model and data governance" },
  audit: { path: "audit-visibility", label: "Copilot audit and usage visibility" },
  managedSettings: { path: "managed-settings", label: "How managed settings work" },
  sandbox: { path: "cli-sandboxing", label: "Sandboxing in Copilot CLI and the Copilot app" },
  mcp: { path: "mcp-governance", label: "MCP server governance" },
  plugins: { path: "plugin-marketplaces", label: "Plugin marketplace governance" },
} as const

type LessonId = keyof typeof governanceLessons

export const governanceLessonByDecision: Readonly<Partial<Record<string, LessonId>>> = {
  "copilot-license-topology": "policyScope",
  "copilot-public-code": "content",
  "copilot-content-exclusion": "content",
  "copilot-model-policy": "models",
  "copilot-usage-metrics": "audit",
  "copilot-agent-bypass-mode": "managedSettings",
  "copilot-computer-use": "managedSettings",
  "copilot-browser-use": "managedSettings",
  "copilot-local-sandbox": "sandbox",
  "copilot-assisted-permissions": "managedSettings",
  "copilot-mcp-server-posture": "mcp",
  "copilot-plugin-marketplaces": "plugins",
  "copilot-managed-settings-refresh": "managedSettings",
}

export function governanceLessonPath(id: LessonId) {
  return `docs/sections/${governanceLessons[id].path}.md`
}

export function governanceLesson(id: LessonId) {
  return {
    label: governanceLessons[id].label,
    url: `https://github.com/${governanceTrainingRepo}/blob/${governanceTrainingRef}/${governanceLessonPath(id)}`,
  }
}

export function governanceTrainingFor(decisionId: string) {
  const lesson = Object.hasOwn(governanceLessonByDecision, decisionId) && governanceLessonByDecision[decisionId]
  return lesson ? governanceLesson(lesson) : undefined
}
