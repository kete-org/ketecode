// An edit waiting for approval, as a diff: the runtime sends the proposed patches with the permission
// request (`permission.asked`, metadata.files). Kept free of the `vscode` module so it can be unit-tested.
import { after, changedPart } from "./review"

export type Proposal = {
  readonly id: string
  readonly sessionID: string
  readonly files: ReadonlyArray<{ readonly file: string; readonly patch: string }>
}

/** The proposed edit in a permission request, or undefined when it asks for something else. */
export function proposal(request: unknown): Proposal | undefined {
  if (!isRecord(request) || typeof request.id !== "string" || typeof request.sessionID !== "string") return undefined
  if (request.action !== "edit" || !isRecord(request.metadata) || !Array.isArray(request.metadata.files)) return undefined
  const files = request.metadata.files.flatMap((item: unknown) =>
    isRecord(item) && typeof item.file === "string" && typeof item.patch === "string" ? [{ file: item.file, patch: item.patch }] : [],
  )
  // A file that can't be shown must not be approved from a diff that leaves it out.
  if (files.length === 0 || files.length !== request.metadata.files.length) return undefined
  return { id: request.id, sessionID: request.sessionID, files }
}

/**
 * Both sides of a proposed change. `current` is the file on disk, undefined when it doesn't exist or
 * isn't readable here. A patch that doesn't fit it (a move, another folder, a file outside the
 * workspace) gives only the changed part, never a guess at the whole file.
 */
export function sides(patch: string, current: string | undefined): { before: string; after: string; partial: boolean } {
  // The runtime compares the text without its byte order mark.
  const text = current?.replace(/^\uFEFF/, "")
  try {
    return { before: text ?? "", after: after(patch, text), partial: false }
  } catch {
    return { ...changedPart(patch), partial: true }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
