// Stops a session overwriting a file whose current version it hasn't seen. With agents working in
// parallel (subagents, several sessions in one checkout), a whole-file `write` based on an old
// read silently discards whatever another agent or the user changed since.
//
// Each session's reads, writes, edits and patches record a fingerprint (SHA-256) of the file as it
// then was. `write` to an existing file is refused unless the file still matches the session's
// last fingerprint of it: "read it again first". `edit` and `patch` aren't checked: they match on
// the surrounding text, so they already fail rather than clobber when that text changed. `notebook`
// changes are checked: they name a cell by number, which may be another cell by now.
//
// Files larger than 5 MiB aren't fingerprinted, and so aren't protected. Fingerprints live in
// memory, per location, bounded to the most recent 5000; after a restart a session reads again.

export * as KeteStaleWrite from "./stale-write.js"

import { createHash } from "node:crypto"
import { Tool } from "@opencode/schema/tool"
import type { Context as PluginContext } from "@opencode/plugin/effect/plugin"
import { Effect, Predicate } from "effect"
import { FileAccess } from "../file-access.js"
import { KeteTouchedFiles } from "./touched-files.js"

export const MAX_BYTES = 5 * 1024 * 1024
export const MAX_ENTRIES = 5000

/** "missing": no file; "untracked": too large or not a regular file. */
export type Fingerprint = string | "missing" | "untracked"

/** The latest fingerprint each session has seen of each file, least recently used first. */
export class Seen {
  private readonly entries = new Map<string, string>()

  constructor(private readonly limit = MAX_ENTRIES) {}

  private key(sessionID: string, file: string) {
    return `${sessionID}\u0000${file}`
  }

  get(sessionID: string, file: string) {
    return this.entries.get(this.key(sessionID, file))
  }

  set(sessionID: string, file: string, fingerprint: Fingerprint) {
    const key = this.key(sessionID, file)
    this.entries.delete(key)
    if (fingerprint === "missing" || fingerprint === "untracked") return
    this.entries.set(key, fingerprint)
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.limit) break
      this.entries.delete(oldest)
    }
  }
}

/** Why a write of `current` by a session that last saw `seen` must not go ahead, if it mustn't. */
export function refusal(path: string, current: Fingerprint, seen: string | undefined) {
  if (current === "missing" || current === "untracked" || current === seen) return undefined
  if (seen === undefined)
    return `${path} already exists and this session hasn't read it. Read it first, then write it, or use edit for a partial change.`
  return `${path} changed since this session last read it (another agent or the user edited it). Read it again before overwriting it.`
}

const stringField = (input: unknown, field: string) =>
  Predicate.isObject(input) && Predicate.hasProperty(input, field) && typeof input[field] === "string"
    ? input[field]
    : undefined

export const Plugin = {
  id: "kete.stale-write",
  effect: Effect.fn("KeteStaleWrite.Plugin")(function* (ctx: PluginContext) {
    const access = yield* FileAccess.Service
    const seen = new Seen()

    // Files are read, and remembered, in the target's own environment: the same path on two machines is two files.
    const fingerprint = (target: FileAccess.Target): Effect.Effect<Fingerprint> =>
      Effect.gen(function* () {
        const info = yield* target.environment.files.stat(target.absolute)
        if (info.type !== "file" || info.size > MAX_BYTES) return "untracked" as const
        const { bytes } = yield* target.environment.files.read(target.absolute)
        return createHash("sha256").update(bytes).digest("hex")
      }).pipe(
        Effect.catchTag("Environment.NotFound", () => Effect.succeed("missing" as const)),
        Effect.catch(() => Effect.succeed("untracked" as const)),
      )

    const resolve = (path: string) => access.resolve({ path, kind: "file" }).pipe(Effect.option)

    const remember = (sessionID: string, target: FileAccess.Target) =>
      fingerprint(target).pipe(Effect.map((current) => seen.set(sessionID, FileAccess.key(target), current)))

    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.gen(function* () {
        const notebook = event.tool === "notebook" && stringField(event.input, "action") !== "view"
        if (event.tool !== "write" && !notebook) return
        const path = stringField(event.input, "path")
        if (path === undefined) return
        const file = yield* resolve(path)
        if (file._tag === "None") return
        const message = refusal(path, yield* fingerprint(file.value), seen.get(event.sessionID, FileAccess.key(file.value)))
        if (message === undefined) return
        return yield* new Tool.Error({
          message: notebook ? `${path} isn't as this session last saw it. View it with the notebook tool, then make the change.` : message,
        })
      }),
    )

    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.gen(function* () {
        if (event.status !== "completed") return
        const viewed = event.tool === "read" || (event.tool === "notebook" && stringField(event.input, "action") === "view")
        const read = viewed ? stringField(event.input, "path") : undefined
        const paths = read !== undefined ? [read] : KeteTouchedFiles.from(event.tool, event.input).map((file) => file.path)
        for (const path of paths) {
          const target = yield* resolve(path)
          if (target._tag === "Some") yield* remember(event.sessionID, target.value)
        }
      }),
    )
  }),
}
