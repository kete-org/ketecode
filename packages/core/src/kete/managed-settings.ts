// The administrator's settings (docs/managed-settings.md) are loaded by upstream's config code: their policies are read
// first and everything else last, so nothing a user writes overrides them. Upstream skips a file it can't use, or a
// setting in it, with a log line; for these files that would quietly lift the restrictions, so the load fails instead:
// a start stops with the reason, and a running server keeps the settings it has.

export * as KeteManagedSettings from "./managed-settings.js"

import path from "path"
import { Document, type Entry, Info } from "@opencode/schema/config"
import type { FSUtil } from "@opencode/util/fs-util"
import { Brand } from "@opencode/util/kete/brand"
import { KeteManagedSettings as Paths } from "@opencode/util/kete/managed-settings"
import { Effect, Option, Schema } from "effect"
import { type ParseError, parse } from "jsonc-parser"
import type { ConfigDiscovery } from "../config/discovery.js"
import { ConfigNormalize } from "../config/normalize.js"

const decodeInfo = Schema.decodeUnknownOption(Info, { errors: "all", onExcessProperty: "ignore" })

const managed = new WeakSet<Entry>()

/** Marks the entries `load` built from managed files. Their path can't tell: a user may point KETE_CONFIG_DIR there. */
export function mark(entries: readonly Entry[]) {
  for (const entry of entries) managed.add(entry)
}

/** Whether an administrator wrote this entry. */
export const is = (entry: Entry) => managed.has(entry)

/** Why a managed file can't be used as written, if it can't. */
export function problem(text: string): string | undefined {
  // Its value would come from the user, and could close the string and replace the rules around it.
  if (/\{(env|file):/.test(text)) return "{env:…} and {file:…} can't be used here"
  const errors: ParseError[] = []
  const input: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0) return "it isn't valid JSON"
  const result = ConfigNormalize.normalize(input)
  const invalid = result.diagnostics.find((item) => item.kind !== "removed")
  if (invalid) return `${invalid.path.join(".")}: ${invalid.message}`
  if (result.type === "rejected" || Option.isNone(decodeInfo(result.encoded))) return "a setting has the wrong type or value"
  return undefined
}

/** Fails unless every managed file that exists was loaded whole. `texts`: the files the load read. */
export const verify = Effect.fnUntraced(function* (
  fs: FSUtil.Interface,
  sources: ConfigDiscovery.Sources,
  texts: ReadonlyMap<string, string>,
  loaded: readonly Entry[],
) {
  const system = sources.system?.path
  const files = system === undefined ? [] : Brand.configFiles.map((name) => path.join(system, name))
  for (const file of [...files, ...(sources.preferences ? [sources.preferences] : [])]) {
    const text = texts.get(file)
    if (text === undefined) {
      // The reader treats a file it may not read like one that isn't there.
      const missing = yield* fs.stat(file).pipe(
        Effect.as(false),
        Effect.catch((error) => Effect.succeed(error.reason._tag === "NotFound")),
      )
      if (missing) continue
    }
    const reason =
      text === undefined
        ? "it can't be read"
        : (problem(text) ??
          (loaded.some((entry): entry is Document => entry.type === "document" && entry.path === file)
            ? undefined
            : "it couldn't be loaded"))
    if (reason !== undefined) return yield* Effect.die(new Error(Paths.message(file, reason)))
  }
})
