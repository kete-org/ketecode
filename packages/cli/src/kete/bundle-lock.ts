// `bundles.lock.json` v1, in the scope a bundle is installed into: where each bundle came from and exactly what
// it added (files with their SHA-256, hooks, MCP servers), so update and remove touch nothing else. The global
// one also holds the marketplaces. Rules as util's skill-lock.ts: an unreadable file is refused, never replaced.

export * as KeteBundleLock from "./bundle-lock"

import { randomUUID } from "node:crypto"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Schema } from "effect"
import { ConfigKete } from "@opencode/schema/config/kete"
import { KeteSkillLock } from "@opencode/util/kete/skill-lock"

export const Marketplace = Schema.Struct({ source: Schema.String, git: Schema.Boolean, ref: Schema.optional(Schema.String) })
export type Marketplace = typeof Marketplace.Type

export const AddedHook = Schema.Struct({ event: Schema.Literals(ConfigKete.HookEvents), hook: Schema.Record(Schema.String, Schema.Unknown) })
export type AddedHook = typeof AddedHook.Type

export const Entry = Schema.Struct({
  marketplace: Schema.Struct({ name: Schema.String, ...Marketplace.fields }),
  version: Schema.optional(Schema.String),
  commit: Schema.optional(Schema.String),
  /** Relative to the scope, with forward slashes. */
  files: Schema.Record(Schema.String, Schema.String),
  /** The config file's name, relative to the scope's base folder. */
  config: Schema.optional(Schema.String),
  hooks: Schema.Array(AddedHook),
  mcp: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
  installedAt: Schema.String,
})
export type Entry = typeof Entry.Type

export const Lock = Schema.Struct({
  version: Schema.Literal(1),
  marketplaces: Schema.Record(Schema.String, Marketplace),
  bundles: Schema.Record(Schema.String, Entry),
})
export type Lock = typeof Lock.Type

export const file = (scope: string) => path.join(scope, "bundles.lock.json")

export async function read(scope: string): Promise<Lock> {
  const text = await readFile(file(scope), "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
  if (text === undefined) return { version: 1, marketplaces: {}, bundles: {} }
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Lock))(text)
  if (decoded._tag === "None") throw new Error(`${file(scope)} is not a version 1 bundles lockfile; not changing it`)
  return decoded.value
}

/** Re-reads the lock, changes it and replaces the file atomically. */
export async function update(
  scope: string,
  change: (lock: { marketplaces: Record<string, Marketplace>; bundles: Record<string, Entry> }) => void,
) {
  const lock = await read(scope)
  const next = { marketplaces: { ...lock.marketplaces }, bundles: { ...lock.bundles } }
  change(next)
  await mkdir(scope, { recursive: true, mode: 0o700 })
  const temporary = `${file(scope)}.${randomUUID()}.tmp`
  await writeFile(temporary, JSON.stringify({ version: 1, ...next }, null, 2) + "\n", { mode: 0o600 })
  await KeteSkillLock.renameRetry(temporary, file(scope)).catch(async (error: unknown) => {
    await rm(temporary, { force: true })
    throw error
  })
}
