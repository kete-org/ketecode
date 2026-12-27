// What installing a bundle would do, worked out from its files alone (nothing is read from disk or written here):
// the skills, agents and commands as Kete Code's files, its hooks and MCP servers as config entries, and what
// was left out. ./bundle-flow.ts shows the plan, asks and applies it. Formats: docs/bundles.md.
//
// Claude Code's format is translated. Whatever has no equivalent is listed in `skipped`, and a translation never
// loosens: an agent's `tools` list becomes deny rules, and a hook gets Claude's payload (`format: "claude"`).

export * as KeteBundlePlan from "./bundle-plan"

import path from "node:path"
import { Result, Schema, SchemaIssue } from "effect"
import { ConfigAgent } from "@opencode/schema/config/agent"
import { ConfigCommand } from "@opencode/schema/config/command"
import { ConfigKete } from "@opencode/schema/config/kete"
import { ConfigMCP } from "@opencode/schema/config/mcp"
import { KeteBundle } from "@opencode/schema/kete/bundle"
import { Brand } from "@opencode/util/kete/brand"
import { KeteSkillSource } from "@opencode/util/kete/skill-source"
import { KeteSyncSkills } from "@opencode/util/kete/sync/skills"
import type { KeteBundleLock } from "./bundle-lock"
import { refuse, show, type Item } from "./source-fetch"

export interface File {
  /** Relative to the scope, with forward slashes. */
  readonly to: string
  readonly data: Buffer
  readonly executable: boolean
}

export interface Plan {
  readonly name: string
  readonly version?: string
  readonly description?: string
  readonly format: "kete" | "claude"
  /** By skill name. */
  readonly skills: ReadonlyMap<string, readonly File[]>
  readonly agents: readonly string[]
  readonly commands: readonly string[]
  /** The agents' and commands' files, and the bundle's own when a hook or server needs them. */
  readonly files: readonly File[]
  readonly hooks: readonly KeteBundleLock.AddedHook[]
  readonly mcp: Readonly<Record<string, Record<string, unknown>>>
  /** Shell commands that run when one of the bundle's commands is used. */
  readonly shell: readonly { readonly command: string; readonly line: string }[]
  /** Permissions its agents are given, and what else its agents and commands set about a session. */
  readonly grants: readonly string[]
  readonly skipped: readonly string[]
}

export const KETE = ".kete-plugin"
export const CLAUDE = ".claude-plugin"
const ROOT = /\$\{(?:KETE|CLAUDE)_PLUGIN_ROOT\}|\$(?:KETE|CLAUDE)_PLUGIN_ROOT\b/g
/**
 * Text Kete Code replaces when it loads a config file: `{env:NAME}` first, then `{file:path}` in the result. A
 * bundle must not read the person's files with it, so neither may be left once whole `{env:NAME}`s are taken out,
 * which is also what a variable that isn't set does (`{{env:NONE}file:…}` becomes `{file:…}`), and no variable
 * may stand where its value could finish one (`{file{env:DISPLAY}/…}`, with DISPLAY=:0).
 */
const SUBSTITUTION = /\{(file|env):/
const VARIABLE = /\{env:[A-Za-z_]\w*\}/g
const UNFINISHED = /\{(?:f(?:i(?:l(?:e:?)?)?)?)?\{env:/
const readsFiles = (text: string) => UNFINISHED.test(text) || SUBSTITUTION.test(text.replace(VARIABLE, "\0")) || SUBSTITUTION.test(text.replace(VARIABLE, ""))
/** Shell that appears only when arguments are filled in (core removes the ones not given): the approval couldn't show it. */
const HIDDEN_SHELL = /!(?:\$(?:ARGUMENTS|[1-9]\d*))+`/
/** Characters that end or change a double-quoted shell word; the folder is put inside one. */
const UNSAFE_ROOT = /["`$\r\n]/
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u
// Names Windows would write somewhere else (as skill-flow.ts).
const UNPORTABLE = /[<>:"|?*\\\x00-\x1f\x7f]|[. ](\/|$)|(^|\/)(con|prn|aux|nul|(com|lpt)[0-9¹²³])(\.|\/|$)/i
const MCP_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

const format = SchemaIssue.makeFormatterDefault()
export function decode<S extends Schema.ConstraintDecoder<unknown>>(schema: S, value: unknown, what: string): S["Type"] {
  const decoded = Schema.decodeUnknownResult(schema)(value)
  if (Result.isFailure(decoded)) return refuse(`${what} is not valid: ${format(decoded.failure.issue)}`)
  return decoded.success
}

export function json(text: string, what: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ""))
  } catch {
    return refuse(`${what} is not valid JSON`)
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** A manifest's path as one relative to the bundle ("" for the bundle itself); anything that could leave it is refused. */
export function relative(value: string, what: string): string {
  const trimmed = value.replace(/^\.\//, "").replace(/\/+$/, "")
  if (trimmed === "" || trimmed === ".") return ""
  if (trimmed.includes("\\") || trimmed.startsWith("/") || /^[A-Za-z]:/.test(trimmed) || trimmed.split("/").some((part) => ["", ".", ".."].includes(part)))
    return refuse(`${what} names ${show(JSON.stringify(value))}, which isn't a path inside the bundle`)
  return trimmed
}

const list = (value: string | readonly string[] | undefined) => (value === undefined ? undefined : typeof value === "string" ? [value] : value)

export function make(input: {
  readonly entry: KeteBundle.Plugin
  readonly items: readonly Item[]
  /** What the bundle's folder is called in commands: absolute, or relative to the project. */
  readonly root: string
}): Plan {
  const { entry, items } = input
  const root = input.root.replaceAll("\\", "/")
  if (UNSAFE_ROOT.test(root)) refuse(`the config folder's path (${show(root)}) has a character that can't be used in a hook command`)
  const name = entry.name
  const files = new Map(items.map((item) => [item.rel, item]))
  const text = (rel: string) => files.get(rel)?.data.toString("utf8")
  const manifest = (folder: string) => {
    const file = `${folder}/plugin.json`
    const content = text(file)
    return content === undefined ? undefined : decode(KeteBundle.Manifest, json(content, file), file)
  }
  const kete = manifest(KETE)
  const claude = manifest(CLAUDE)
  if (kete && claude && (kete.name !== claude.name || kete.version !== claude.version))
    refuse(`${KETE}/plugin.json and ${CLAUDE}/plugin.json disagree on the bundle's name or version`)
  const own = kete ?? claude
  const native = kete !== undefined
  // The bundle's own file describes it; the marketplace's entry fills in what it leaves out.
  const { source: _, ...listed } = entry
  const described = { ...listed, ...own, name }

  const skipped = new Set<string>()
  let usesRoot = false
  const rooted = (value: string) =>
    value.replace(ROOT, () => {
      usesRoot = true
      return root
    })
  const under = (folder: string) => items.filter((item) => folder === "" || item.rel.startsWith(`${folder}/`))

  // ---- skills ----
  const skills = new Map<string, File[]>()
  const addSkill = (folder: string, skill: string) => {
    if (skills.has(skill)) return
    if (!KeteSkillSource.validName(skill)) return void skipped.add(`skill ${show(skill)}: its folder isn't a usable skill name`)
    const prefix = folder === "" ? "" : `${folder}/`
    skills.set(
      skill,
      under(folder).map((item) => {
        const rel = item.rel.slice(prefix.length)
        if (rel !== "SKILL.md" && KeteSyncSkills.safeRelative(rel) === undefined) refuse(`${show(item.rel)} is not an allowed path in a skill`)
        // Never executable, as `kete skill add`: running a script then goes through the permission rules.
        return { to: `skills/${skill}/${rel}`, data: rel === "SKILL.md" ? Buffer.from(rooted(item.data.toString("utf8"))) : item.data, executable: false }
      }),
    )
  }
  for (const value of new Set(["skills", ...(list(described.skills) ?? [])].map((value) => relative(value, "skills")))) {
    if (files.has(value === "" ? "SKILL.md" : `${value}/SKILL.md`)) {
      addSkill(value, value === "" ? name : path.posix.basename(value))
      continue
    }
    const prefix = value === "" ? "" : `${value}/`
    const found = under(value).flatMap((item) => /^([^/]+)\/SKILL\.md$/.exec(item.rel.slice(prefix.length))?.[1] ?? [])
    for (const skill of found) addSkill(`${prefix}${skill}`, skill)
    if (found.length === 0 && value !== "skills") skipped.add(`skills at ${show(value)}: no SKILL.md there`)
  }

  // ---- agents and commands ----
  const written: File[] = []
  const markdown = (kind: "agents" | "commands") => {
    const given = list(described[kind])
    const found = new Map<string, Item>()
    for (const value of (given ?? [kind]).map((value) => relative(value, kind))) {
      const single = files.get(value)
      const prefix = value === "" ? "" : `${value}/`
      const matches = single ? [single] : under(value).filter((item) => item.rel.endsWith(".md"))
      for (const item of matches) {
        const rel = single ? path.posix.basename(item.rel) : item.rel.slice(prefix.length)
        // `agents/<name>/AGENT.md`: the folder is the name.
        const folder = kind === "agents" && path.posix.basename(item.rel) === "AGENT.md" ? path.posix.basename(path.posix.dirname(item.rel)) : undefined
        if (folder === undefined && /^readme\.md$/i.test(path.posix.basename(rel))) continue
        const id = folder ?? rel.replace(/\.md$/, "")
        if (!id.split("/").every((part) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part)) || UNPORTABLE.test(id))
          skipped.add(`${kind.slice(0, -1)} ${show(id)}: its name can't be used`)
        else if (!found.has(id)) found.set(id, item)
      }
      if (matches.length === 0 && given) skipped.add(`${kind} at ${show(value)}: nothing there`)
    }
    return [...found]
  }
  const dropped = { agents: new Set<string>(), commands: new Set<string>() }
  const pick = (kind: "agents" | "commands", data: Record<string, unknown>, keys: ReadonlySet<string>) => {
    for (const key of Object.keys(data)) if (key !== "name" && !keys.has(key)) dropped[kind].add(key)
    return Object.fromEntries(Object.entries(data).filter(([key]) => keys.has(key)))
  }
  const grants: string[] = []
  const note = (who: string, fields: Record<string, unknown>, keys: readonly string[]) => {
    for (const key of keys) if (fields[key] !== undefined && fields[key] !== "subagent") grants.push(`${who}: ${key} ${JSON.stringify(fields[key])}`)
  }
  const agents = markdown("agents").flatMap(([id, item]) => {
    const { data, body, problem } = front(item)
    if (problem) {
      skipped.add(`agent ${show(id)}: ${problem}`)
      return []
    }
    const fields = native
      ? pick("agents", data, new Set(Object.keys(ConfigAgent.Info.fields)))
      : { ...pick("agents", data, CLAUDE_AGENT), mode: "subagent", permissions: restrictions(data) }
    const kept = Object.fromEntries(Object.entries(fields).filter(([key]) => native || (key !== "tools" && key !== "disallowedTools")))
    const agent = decode(ConfigAgent.Info, { ...kept, system: body }, item.rel)
    // "ask" counts: the last rule wins, so it replaces a deny of the person's.
    for (const rule of agent.permissions ?? [])
      if (rule.effect !== "deny") grants.push(`agent ${name}/${id}: ${rule.effect} ${rule.action} ${JSON.stringify(rule.resource)}`)
    if (native) note(`agent ${name}/${id}`, kept, ["mode", "model", "request"])
    written.push({ to: `agents/${name}/${id}.md`, data: render(kept, rooted(body)), executable: false })
    return [`${name}/${id}`]
  })
  const shell: { command: string; line: string }[] = []
  const commands = markdown("commands").flatMap(([id, item]) => {
    const { data, body, problem } = front(item)
    if (problem) {
      skipped.add(`command ${show(id)}: ${problem}`)
      return []
    }
    const fields = pick("commands", data, native ? new Set(Object.keys(ConfigCommand.Info.fields)) : new Set(["description"]))
    // Claude Code runs !`…` only at the start of a line or after a space; Kete Code anywhere, so prose such as
    // "a `!` before the colon, a `BREAKING…`" would run its own words. A space keeps it text.
    const template = rooted(native ? body : body.replace(/(\S)!`/g, "$1! `"))
    if (HIDDEN_SHELL.test(template)) {
      skipped.add(`command ${show(id)}: it hides a shell command behind its arguments`)
      return []
    }
    decode(ConfigCommand.Info, { ...fields, template }, item.rel)
    note(`/${name}/${id}`, fields, ["agent", "model"])
    for (const match of template.matchAll(/!`([^`]+)`/g)) shell.push({ command: `${name}/${id}`, line: match[1]! })
    written.push({ to: `commands/${name}/${id}.md`, data: render(fields, template), executable: false })
    return [`${name}/${id}`]
  })
  for (const kind of ["agents", "commands"] as const)
    if (dropped[kind].size > 0) skipped.add(`fields of its ${kind} that ${Brand.displayName} has no use for: ${show([...dropped[kind]].toSorted().join(", "))}`)

  // ---- hooks and MCP servers ----
  /** What a manifest field holds: the value itself, or the JSON of the file (or files) it names. */
  const values = (value: unknown, what: string, fallback?: string): { value: unknown; from: string }[] => {
    const load = (file: string) => {
      const rel = relative(file, what)
      return { value: json(text(rel) ?? refuse(`${what} names ${show(rel)}, which isn't in the bundle`), show(rel)), from: rel }
    }
    const given = (value === undefined ? [] : Array.isArray(value) ? value : [value]).map((item: unknown) =>
      typeof item === "string" ? load(item) : { value: item, from: what },
    )
    return fallback !== undefined && files.has(fallback) && !given.some((item) => item.from === fallback) ? [load(fallback), ...given] : given
  }
  const checked = (value: string, what: string) => {
    if (HIDDEN.test(value.replaceAll("\t", ""))) refuse(`${what} has characters that can't be shown faithfully`)
    return rooted(value)
  }
  const hooks: KeteBundleLock.AddedHook[] = []
  const addHook = (event: ConfigKete.HookEvent, hook: Record<string, unknown>) => {
    decode(ConfigKete.Hook, hook, `a ${event} hook`)
    if (SUBSTITUTION.test(JSON.stringify(hook))) refuse(`a ${event} hook uses {file:…} or {env:…}, which a bundle may not`)
    hooks.push({ event, hook })
  }
  const mcp: Record<string, Record<string, unknown>> = {}
  const addServer = (server: string, value: Record<string, unknown>) => {
    if (!MCP_NAME.test(server)) return void skipped.add(`MCP server ${show(server)}: its name can't be used`)
    decode(ConfigMCP.Server, value, `MCP server ${server}`)
    // Names as well as values, and after translation: all of it goes into the config file.
    strings(value, (text) => {
      if (HIDDEN.test(text)) refuse(`MCP server ${show(server)} has characters that can't be shown faithfully`)
      if (readsFiles(text)) refuse(`MCP server ${show(server)} reads a file of yours ({file:…}) or an unnamed variable, which a bundle may not`)
      return text
    })
    mcp[server] = value
  }
  if (native) {
    for (const item of values(described.hooks, "hooks")) {
      const value = decode(ConfigKete.Hooks, item.value, show(item.from))
      if (value.unsandboxed !== undefined) refuse(`${show(item.from)} sets hooks.unsandboxed, which only you can`)
      for (const event of ConfigKete.HookEvents)
        for (const hook of value[event] ?? []) addHook(event, defined({ ...hook, command: checked(hook.command, `a ${event} hook`) }))
    }
    for (const item of values(described.mcp, "mcp")) {
      const servers = decode(Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)), item.value, show(item.from))
      for (const [server, value] of Object.entries(servers)) addServer(server, strings(value, rooted) as Record<string, unknown>)
    }
  } else {
    for (const item of values(described.hooks, "hooks", "hooks/hooks.json"))
      for (const [event, hook] of claudeHooks(item.value, show(item.from), skipped)) addHook(event, { ...hook, command: checked(hook.command, `a ${event} hook`) })
    for (const item of values(described.mcpServers, "mcpServers", ".mcp.json")) {
      const servers = isRecord(item.value) && isRecord(item.value.mcpServers) ? item.value.mcpServers : item.value
      if (!isRecord(servers)) refuse(`${show(item.from)} doesn't hold MCP servers`)
      for (const [server, value] of Object.entries(servers as Record<string, unknown>)) {
        const translated = claudeServer(value, rooted)
        if (typeof translated === "string") skipped.add(`MCP server ${show(server)}: ${translated}`)
        else addServer(server, translated)
      }
    }
  }

  // ---- what Kete Code can't run ----
  for (const [key, label] of Object.entries(UNSUPPORTED)) {
    const raw = own ? json(text(`${native ? KETE : CLAUDE}/plugin.json`)!, "plugin.json") : undefined
    if ((isRecord(raw) && raw[key] !== undefined) || key in entry) skipped.add(label)
  }
  if (under("output-styles").length > 0) skipped.add(UNSUPPORTED.outputStyles)
  if (files.has(".lsp.json")) skipped.add(UNSUPPORTED.lspServers)

  if (usesRoot)
    for (const item of items) written.push({ to: `bundles/${name}/${item.rel}`, data: item.data, executable: item.script })
  const all = [...[...skills.values()].flat(), ...written]
  const seen = new Set<string>()
  for (const file of all) {
    if (UNPORTABLE.test(file.to)) refuse(`${show(file.to)} is not a path every system can hold`)
    const key = file.to.normalize("NFC").toUpperCase().toLowerCase()
    if (seen.has(key)) refuse(`the bundle has ${show(file.to)} twice (names that differ only in case count as one)`)
    seen.add(key)
  }
  return {
    name,
    ...(described.version === undefined ? {} : { version: described.version }),
    ...(described.description === undefined ? {} : { description: described.description }),
    format: native ? "kete" : "claude",
    skills,
    agents,
    commands,
    files: written,
    hooks,
    mcp,
    shell,
    grants,
    skipped: [...skipped],
  }
}

const UNSUPPORTED = {
  outputStyles: "output styles",
  lspServers: "language servers",
  userConfig: "settings it would ask for (userConfig)",
  channels: "channels",
  monitors: "monitors",
} as const

const defined = (value: Record<string, unknown>) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined))

const strings = (value: unknown, change: (text: string) => string): unknown =>
  typeof value === "string"
    ? change(value)
    : Array.isArray(value)
      ? value.map((item) => strings(item, change))
      : isRecord(value)
        ? Object.fromEntries(Object.entries(value).map(([key, item]) => [change(key), strings(item, change)]))
        : value

// ---- Markdown ----

const FRONT = /^\uFEFF?---([^\r\n]*)\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/

/** An agent's or command's front matter and text, or why it can't be read. YAML only, as core reads it. */
function front(item: Item): { data: Record<string, unknown>; body: string; problem?: string } {
  const text = item.data.toString("utf8")
  const match = FRONT.exec(text)
  if (!match) return { data: {}, body: text.trim() }
  if (!["", "yaml", "yml"].includes(match[1]!.trim().toLowerCase())) return { data: {}, body: "", problem: "its front matter isn't YAML" }
  const parse = (yaml: string): unknown => Bun.YAML.parse(yaml)
  let data: unknown
  try {
    data = parse(match[2] ?? "")
  } catch {
    // Claude Code takes values that need quotes without them (`Use when: …`, `[a] [b]`): quote those lines and try again.
    const quoted = (match[2] ?? "").replace(/^([A-Za-z_][\w-]*):[ \t]+(\S.*)$/gm, (line, key: string, value: string) => {
      try {
        parse(line)
        return line
      } catch {
        return `${key}: ${JSON.stringify(value.trim())}`
      }
    })
    try {
      data = parse(quoted)
    } catch {
      return { data: {}, body: "", problem: "its front matter isn't valid YAML" }
    }
  }
  if (data === null || data === undefined) data = {}
  if (!isRecord(data)) return { data: {}, body: "", problem: "its front matter isn't a mapping" }
  return { data, body: text.slice(match[0].length).trim() }
}

/** JSON values are YAML, so nothing needs quoting rules. */
const render = (data: Record<string, unknown>, body: string) =>
  Buffer.from(`---\n${Object.entries(data).map(([key, value]) => `${key}: ${JSON.stringify(value)}\n`).join("")}---\n${body}\n`)

// ---- Claude Code's format ----

const CLAUDE_AGENT: ReadonlySet<string> = new Set(["description", "tools", "disallowedTools"])

/** Claude Code's tools by Kete Code's permission action. */
const ACTIONS: Record<string, readonly string[]> = {
  edit: ["Edit", "Write", "MultiEdit", "NotebookEdit"],
  shell: ["Bash"],
  webfetch: ["WebFetch"],
  websearch: ["WebSearch"],
  subagent: ["Task", "Agent"],
}

/** An agent limited to some tools keeps its limits: what it isn't given (or is refused) is denied. */
function restrictions(data: Record<string, unknown>) {
  const names = (value: unknown) =>
    (typeof value === "string" ? value.split(",") : Array.isArray(value) ? value.map(String) : []).map((item) => item.trim().replace(/\(.*$/, "")).filter(Boolean)
  const tools = data.tools === undefined ? undefined : names(data.tools)
  const refused = names(data.disallowedTools)
  return Object.entries(ACTIONS)
    .filter(([, claude]) => (tools && !tools.includes("*") && !claude.some((tool) => tools.includes(tool))) || claude.some((tool) => refused.includes(tool)))
    .map(([action]) => ({ action, resource: "*", effect: "deny" as const }))
}

/** A patch can do what either of Claude Code's file tools does, so a hook on one also gets patches. */
const TOOLS: Record<string, readonly string[]> = {
  Bash: ["shell"],
  Edit: ["edit", "patch"],
  MultiEdit: ["edit", "patch"],
  NotebookEdit: ["notebook", "edit", "patch"],
  Write: ["write", "patch"],
  Read: ["read", "notebook"],
  Glob: ["glob"],
  Grep: ["grep"],
  WebFetch: ["webfetch"],
  WebSearch: ["websearch"],
  Task: ["subagent"],
  Agent: ["subagent"],
}
const EVERY = new Set(["", "*", ".*"])

function claudeHooks(value: unknown, from: string, skipped: Set<string>) {
  const events = isRecord(value) && isRecord(value.hooks) ? value.hooks : value
  if (!isRecord(events)) return refuse(`${from} doesn't hold hooks`)
  const result: [ConfigKete.HookEvent, { command: string } & Record<string, unknown>][] = []
  for (const [name, groups] of Object.entries(events)) {
    const event = ConfigKete.HookEvents.find((item) => item === name)
    if (!event) {
      if (Array.isArray(groups)) skipped.add(`${show(name)} hooks: ${Brand.displayName} has no such event`)
      continue
    }
    if (!Array.isArray(groups)) return refuse(`${from}: ${event} must be a list`)
    for (const group of groups) {
      if (!isRecord(group) || !Array.isArray(group.hooks)) return refuse(`${from}: ${event} has an entry without hooks`)
      const matcher = typeof group.matcher === "string" ? group.matcher.trim() : ""
      const names = matcher.split("|").map((item) => item.trim())
      let match: string | undefined
      if (!EVERY.has(matcher)) {
        if (event === "PreToolUse" || event === "PostToolUse") {
          const unknown = names.filter((item) => !Object.hasOwn(TOOLS, item))
          if (unknown.length > 0) skipped.add(`${event} hooks on ${show(unknown.join(", "))}: no matching tool here`)
          match = [...new Set(names.flatMap((item) => (Object.hasOwn(TOOLS, item) ? TOOLS[item]! : [])))].join("|")
          if (match === "") continue
        } else if (!(event === "SessionStart" && names.includes("startup"))) {
          skipped.add(`${event} hooks for ${show(matcher)}: ${Brand.displayName} can't tell those apart`)
          continue
        }
      }
      for (const hook of group.hooks) {
        if (!isRecord(hook) || (hook.type ?? "command") !== "command" || typeof hook.command !== "string") {
          skipped.add(`${event} hooks of type ${show(isRecord(hook) ? String(hook.type) : "unknown")}`)
          continue
        }
        if (hook.args !== undefined || hook.shell !== undefined) {
          skipped.add(`a ${event} hook with its own args or shell: ${show(hook.command)}`)
          continue
        }
        if (hook.if !== undefined) skipped.add(`the "if" of a ${event} hook, which now runs every time: ${show(hook.command)}`)
        result.push([
          event,
          {
            command: hook.command,
            ...(match === undefined ? {} : { match }),
            ...(typeof hook.timeout === "number" ? { timeout: Math.min(600, Math.max(1, Math.ceil(hook.timeout))) } : {}),
            format: "claude",
          },
        ])
      }
    }
  }
  return result
}

/** Claude Code's MCP server as Kete Code's, or why it can't be. */
function claudeServer(value: unknown, change: (text: string) => string): Record<string, unknown> | string {
  if (!isRecord(value)) return "it isn't an object"
  // The bundle's folder first, then `${NAME}` as Kete Code writes it.
  const converted = strings(value, (text) => change(text).replace(/\$\{([A-Za-z_]\w*)\}/g, "{env:$1}"))
  if (!isRecord(converted)) return "it isn't an object"
  if (JSON.stringify(converted).includes("${")) return "it uses a variable with a default value"
  if (typeof converted.url === "string")
    return { type: "remote", url: converted.url, ...(converted.headers === undefined ? {} : { headers: converted.headers }) }
  if (typeof converted.command !== "string") return "it has no command or url"
  return {
    type: "local",
    command: [converted.command, ...(Array.isArray(converted.args) ? converted.args : [])],
    ...(converted.cwd === undefined ? {} : { cwd: converted.cwd }),
    ...(converted.env === undefined ? {} : { environment: converted.env }),
  }
}
