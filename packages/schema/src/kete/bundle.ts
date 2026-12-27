// The files that describe a plugin bundle and a marketplace of them (docs/bundles.md): Kete Code's own
// (`.kete-plugin/`) and Claude Code's (`.claude-plugin/`), which share their layout. `hooks`, `mcp` and
// `mcpServers` stay unknown here: they may also name files, and each format's shape is checked when read.

export * as KeteBundle from "./bundle.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

export const Paths = Schema.Union([Schema.String, Schema.Array(Schema.String)])

const fields = {
  version: Schema.String.pipe(optional),
  description: Schema.String.pipe(optional),
  skills: Paths.pipe(optional),
  agents: Paths.pipe(optional),
  commands: Paths.pipe(optional),
  hooks: Schema.Unknown.pipe(optional),
  /** Kete Code's MCP servers, as in `mcp.servers`. */
  mcp: Schema.Unknown.pipe(optional),
  /** Claude Code's MCP servers. */
  mcpServers: Schema.Unknown.pipe(optional),
}

export const Manifest = Schema.Struct({ name: Schema.String, ...fields })
export type Manifest = typeof Manifest.Type

/** Where a plugin's files are: a folder of the marketplace, or another repository. */
export const PluginSource = Schema.Union([
  Schema.String,
  Schema.Struct({
    source: Schema.String,
    repo: Schema.String.pipe(optional),
    url: Schema.String.pipe(optional),
    path: Schema.String.pipe(optional),
    ref: Schema.String.pipe(optional),
    sha: Schema.String.pipe(optional),
  }),
])
export type PluginSource = typeof PluginSource.Type

export const Plugin = Schema.Struct({ name: Schema.String, source: PluginSource, ...fields })
export type Plugin = typeof Plugin.Type

export const Marketplace = Schema.Struct({
  name: Schema.String,
  metadata: Schema.Struct({ pluginRoot: Schema.String.pipe(optional) }).pipe(optional),
  // Read one by one, so an entry in a newer format doesn't hide the others.
  plugins: Schema.Array(Schema.Unknown),
})
export type Marketplace = typeof Marketplace.Type
