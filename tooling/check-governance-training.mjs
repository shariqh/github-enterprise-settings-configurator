import {
  governanceLessonPath,
  governanceLessons,
  governanceTrainingRef,
  governanceTrainingRepo,
} from "../src/governanceTraining.ts"

const response = await fetch(
  `https://api.github.com/repos/${governanceTrainingRepo}/git/trees/${governanceTrainingRef}?recursive=1`,
  { signal: AbortSignal.timeout(10_000) },
)
if (!response.ok) throw new Error(`Could not read the pinned training tree: HTTP ${response.status}`)

const { tree, truncated } = await response.json()
if (!Array.isArray(tree) || truncated) throw new Error("The pinned training tree is incomplete")

const files = new Set(tree.filter((entry) => entry.type === "blob").map((entry) => entry.path))
const paths = Object.keys(governanceLessons).map(governanceLessonPath)
const missing = paths.filter((path) => !files.has(path))
if (missing.length) throw new Error(`Missing pinned training files: ${missing.join(", ")}`)
console.log(`Verified ${paths.length} lesson paths at ${governanceTrainingRef}`)
