// The files an `edit`, `write`, `patch` or `notebook` call changes, read from its input: since upstream v2.5.1 the tools'
// results are plain text. Paths are as the model wrote them; resolve them with `FileAccess.resolve`.

export * as KeteTouchedFiles from "./touched-files.js"

import { Patch } from "@opencode/util/patch"
import { Predicate, Result } from "effect"

export interface Touched {
  readonly path: string
  readonly operation: "edit" | "write" | "add" | "update" | "delete"
}

const stringField = (input: unknown, field: string) =>
  Predicate.isObject(input) && Predicate.hasProperty(input, field) && typeof input[field] === "string"
    ? input[field]
    : undefined

/** Empty for any other tool. A patch that moves a file names both: the new path added, the old one deleted. */
export function from(tool: string, input: unknown): ReadonlyArray<Touched> {
  if (tool === "edit" || tool === "write") {
    const path = stringField(input, "path")
    return path === undefined ? [] : [{ path, operation: tool }]
  }
  if (tool === "notebook") {
    const path = stringField(input, "path")
    return path === undefined || stringField(input, "action") === "view" ? [] : [{ path, operation: "edit" }]
  }
  if (tool !== "patch") return []
  const parsed = Patch.parse(stringField(input, "patchText") ?? "")
  if (Result.isFailure(parsed)) return []
  return parsed.success.flatMap((hunk): Touched[] =>
    hunk.type === "update" && hunk.movePath && hunk.movePath !== hunk.path
      ? [
          { path: hunk.movePath, operation: "add" },
          { path: hunk.path, operation: "delete" },
        ]
      : [{ path: hunk.path, operation: hunk.type }],
  )
}
