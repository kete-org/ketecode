// `kete bundle install|list|update|remove` and `kete bundle marketplace add|list|remove`: plugin bundles (skills,
// agents, commands, hooks and MCP servers together) from a marketplace repository (docs/bundles.md).
//
// A bundle can run code: its hooks and MCP servers start on their own, and in the global scope no folder trust
// holds them back. So the approval is the gate: it lists every command, server and granted permission in full,
// and nothing is written before the yes. Fetching, policy and the question are ./source-fetch.ts, as for skills;
// ./bundle-plan.ts works out what would be written.
//
// The lock is written first, then the files, then the config, so whatever an interrupted install left behind can
// be removed. Update and remove touch only what the lock lists and the person hasn't changed since. A project's
// lock comes with its repository, so its paths are checked like any other input.
//
// Exit codes as `kete skill`: 0 done, 1 failed, 2 refused or bad input; a refusal writes nothing.

export * as KeteBundleFlow from "./bundle-flow"

import { randomUUID } from "node:crypto"
import { lstat, mkdir, readFile, realpath, rm, rmdir, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { applyEdits, modify, parse, type JSONPath, type ParseError } from "jsonc-parser"
import { KeteBundle } from "@opencode/schema/kete/bundle"
import { Brand } from "@opencode/util/kete/brand"
import { KeteJobMode } from "@opencode/util/kete/job-mode"
import { KeteRedact } from "@opencode/util/kete/redact"
import { KeteSkillLock } from "@opencode/util/kete/skill-lock"
import { KeteSkillSource } from "@opencode/util/kete/skill-source"
import { KeteBundleLock } from "./bundle-lock"
import { KeteBundlePlan } from "./bundle-plan"
import {
  approve,
  collect,
  EXIT,
  exists,
  fetchGit,
  inside,
  isLink,
  policyGate,
  refuse,
  Refused,
  sha256,
  show,
  withWorkspace,
  type ConfirmDeps,
  type FetchDeps,
  type PolicyDeps,
  type Rules,
  type Workspace,
} from "./source-fetch"

export interface Deps extends FetchDeps, ConfirmDeps, PolicyDeps {
  readonly cwd: string
  /** The global config directory (`~/.config/kete`). */
  readonly globalDir: string
  readonly err: (text: string) => void
  /** Slugs of the organization-synced skills. */
  readonly orgSkills: () => Promise<ReadonlySet<string>>
  readonly env?: Record<string, string | undefined>
  readonly now?: () => Date
}

export interface Options {
  readonly project: boolean
  readonly yes: boolean
}

const cli = Brand.cliName
/** Larger than a skill's: a bundle can hold hundreds of them. */
const RULES: Rules = { what: "bundle", maxFiles: 5000, maxBytes: 50 * 1024 * 1024, checkPath: () => {} }
const MAX_MANIFEST = 4 * 1024 * 1024

async function guard(deps: Deps, work: () => Promise<void>): Promise<number> {
  try {
    await work()
    return EXIT.ok
  } catch (error) {
    const message = KeteRedact.text(error instanceof Error ? error.message : String(error))
    deps.err(`${cli} bundle: ${message.split(/\r?\n/).map(show).join("\n")}\n`)
    return error instanceof Refused || error instanceof KeteSkillSource.SourceError ? EXIT.refused : EXIT.failed
  }
}

// ---- the scope ----

interface Scope {
  readonly project: boolean
  /** Where components go: the global config folder or the project's `.kete`. */
  readonly dir: string
  /** Where the config file is looked for: the global config folder or the project. */
  readonly base: string
}

/** A project's folders come from its repository: a symlink there could aim writes and removals elsewhere. */
async function scopeFor(deps: Deps, project: boolean): Promise<Scope> {
  if (!project) return { project, dir: deps.globalDir, base: deps.globalDir }
  const dir = path.join(deps.cwd, Brand.projectDirectory)
  for (const file of [dir, KeteBundleLock.file(dir), ...["skills", "agents", "commands", "bundles"].map((name) => path.join(dir, name))])
    if (await isLink(file)) refuse(`${show(file)} is a symlink; ${cli} only installs into real folders inside the project`)
  return { project, dir, base: deps.cwd }
}

/** The absolute path of one of a bundle's files; refused when it isn't one, or a folder on the way is a symlink. */
async function target(scope: Scope, bundle: string, to: string) {
  const parts = to.split("/")
  const owned = parts[0] === "skills" || (["agents", "commands", "bundles"].includes(parts[0]!) && parts[1] === bundle)
  if (!owned || parts.length < 3 || parts.some((part) => part === "" || part === "." || part === "..") || to.includes("\\"))
    refuse(`the lockfile lists ${show(to)}, which isn't one of ${show(bundle)}'s files; not touching anything`)
  // The first folder may be a link the person made in their own config folder; in a project scopeFor refused it.
  for (let depth = 2; depth <= parts.length; depth++) {
    const file = path.join(scope.dir, ...parts.slice(0, depth))
    if (await isLink(file)) refuse(`${show(file)} is a symlink; not touching it`)
  }
  return path.join(scope.dir, ...parts)
}

const readLock = (scope: Scope) =>
  KeteBundleLock.read(scope.dir).catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error)))

// ---- the config file ----

const configNames = [...Brand.configFiles, ...Brand.configFiles.map((name) => `${Brand.projectDirectory}/${name}`)]

/** The config file the entries go into: the first there is, as `kete mcp add` picks it. */
async function configName(scope: Scope) {
  for (const name of configNames)
    if (await stat(path.join(scope.base, name)).then((info) => info.isFile(), () => false)) return name
  return configNames[0]!
}

interface Config {
  readonly name: string
  readonly text: string
  readonly value: { mcp?: { servers?: Record<string, unknown> }; kete?: { hooks?: Record<string, unknown> } }
}

async function readConfig(scope: Scope, name: string): Promise<Config> {
  if (!configNames.includes(name)) refuse(`the lockfile names ${show(name)} as the config file, which isn't one`)
  const file = path.join(scope.base, name)
  if (scope.project && (await isLink(file))) refuse(`${show(file)} is a symlink; not touching it`)
  const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return "{}"
    throw error
  })
  const errors: ParseError[] = []
  const value: unknown = parse(text, errors, { allowTrailingComma: true })
  if (errors.length > 0 || typeof value !== "object" || value === null || Array.isArray(value))
    refuse(`${show(file)} can't be read as a config file; fix it first`)
  return { name, text, value: value as Config["value"] }
}

const FORMATTING = { formattingOptions: { tabSize: 2, insertSpaces: true } }
const set = (text: string, at: JSONPath, value: unknown, append = false) =>
  applyEdits(text, modify(text, at, value, { ...FORMATTING, ...(append ? { isArrayInsertion: true } : {}) }))
const parsed = (text: string) => parse(text, [], { allowTrailingComma: true }) as Config["value"]
const at = (value: unknown, keys: readonly string[]) =>
  keys.reduce<unknown>((item, key) => (typeof item === "object" && item !== null ? (item as Record<string, unknown>)[key] : undefined), value)
const same = (a: unknown, b: unknown) => Bun.deepEquals(a, b)
const empty = (value: unknown) => typeof value === "object" && value !== null && Object.keys(value).length === 0

type Entries = Pick<KeteBundleLock.Entry, "hooks" | "mcp">

/** The text without entries that are still as installed; `kept` names the ones the person changed or removed. */
function withoutEntries(text: string, entries: Entries) {
  const kept: string[] = []
  for (const { event, hook } of entries.hooks) {
    const found = at(parsed(text), ["kete", "hooks", event])
    const index = Array.isArray(found) ? found.findIndex((item) => same(item, hook)) : -1
    if (index === -1) kept.push(`${event} hook ${show(String(hook.command))}`)
    else text = set(text, ["kete", "hooks", event, index], undefined)
  }
  for (const [name, server] of Object.entries(entries.mcp)) {
    if (same(at(parsed(text), ["mcp", "servers", name]), server)) text = set(text, ["mcp", "servers", name], undefined)
    else kept.push(`MCP server ${show(name)}`)
  }
  // Objects left empty go too: an empty `kete` in a project would still hide the global one.
  const events = [...new Set(entries.hooks.map((item) => item.event))]
  const parents = [
    ...events.map((event) => ["kete", "hooks", event]),
    ...(entries.hooks.length > 0 ? [["kete", "hooks"], ["kete"]] : []),
    ...(Object.keys(entries.mcp).length > 0 ? [["mcp", "servers"], ["mcp"]] : []),
  ]
  for (const keys of parents) if (empty(at(parsed(text), keys))) text = set(text, keys, undefined)
  return { text, kept }
}

function withEntries(text: string, entries: Entries) {
  for (const { event, hook } of entries.hooks) {
    const list = at(parsed(text), ["kete", "hooks", event])
    text = Array.isArray(list) ? set(text, ["kete", "hooks", event, list.length], hook, true) : set(text, ["kete", "hooks", event], [hook])
  }
  for (const [name, server] of Object.entries(entries.mcp)) text = set(text, ["mcp", "servers", name], server)
  return text
}

/** Replaces the config file atomically, unless it changed since it was read. A link in the global folder stays one. */
async function writeConfig(scope: Scope, before: Config, text: string) {
  if (text === before.text) return
  if ((await readConfig(scope, before.name)).text !== before.text) throw new Error(`${before.name} changed meanwhile; nothing was written to it, try again`)
  const named = path.join(scope.base, before.name)
  const file = await realpath(named).catch(() => named)
  const mode = await stat(file).then((info) => info.mode & 0o777, () => 0o600)
  const temporary = `${file}.${randomUUID()}.tmp`
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(temporary, text.endsWith("\n") ? text : `${text}\n`, { mode })
  await KeteSkillLock.renameRetry(temporary, file).catch(async (error: unknown) => {
    await rm(temporary, { force: true })
    throw error
  })
}

// ---- marketplaces and bundles ----

/** A regular file inside `folder`, read as text; undefined when there is none. */
async function readInside(folder: string, rel: string): Promise<string | undefined> {
  const file = path.join(folder, ...rel.split("/"))
  const info = await lstat(file).catch(() => undefined)
  if (!info) return undefined
  if (!info.isFile() || info.nlink > 1 || info.size > MAX_MANIFEST) return refuse(`${show(rel)} isn't a plain file, or is too large`)
  if (!inside(await realpath(folder), await realpath(file))) return refuse(`${show(rel)} leaves the marketplace's folder`)
  return readFile(file, "utf8")
}

interface Opened {
  readonly folder: string
  readonly commit?: string
}

/** The source's files: a fetched clone, or the local folder itself. */
async function open(deps: Deps, workspace: Workspace, source: KeteSkillSource.Source, ref: string | undefined): Promise<Opened> {
  if (source.kind === "marketplace") return refuse("a bundle marketplace is a git repository or a folder, not marketplace:<slug>")
  if (source.kind === "local") return { folder: source.path }
  const commit = await fetchGit(deps, workspace, source, ref)
  return { folder: workspace.clone, commit }
}

async function readMarketplace(folder: string) {
  for (const file of [`${KeteBundlePlan.KETE}/marketplace.json`, `${KeteBundlePlan.CLAUDE}/marketplace.json`]) {
    const text = await readInside(folder, file)
    if (text !== undefined) return KeteBundlePlan.decode(KeteBundle.Marketplace, KeteBundlePlan.json(text, file), file)
  }
  return refuse(`no ${KeteBundlePlan.KETE}/marketplace.json or ${KeteBundlePlan.CLAUDE}/marketplace.json there; is it a plugin marketplace?`)
}

const pluginNames = (marketplace: KeteBundle.Marketplace) =>
  marketplace.plugins.flatMap((item) => {
    const name = at(item, ["name"])
    return typeof name === "string" ? [name] : []
  })

/** The source a lockfile or manifest records, held to the same rules as one typed in. */
async function sourceOf(entry: KeteBundleLock.Marketplace): Promise<KeteSkillSource.Source> {
  if (entry.ref !== undefined && !validRef(entry.ref)) refuse(`the lockfile's ref ${show(entry.ref)} isn't a branch, tag or commit`)
  if (entry.git) return { kind: "git", url: KeteSkillSource.gitUrl(entry.source) }
  if (!path.isAbsolute(entry.source)) refuse(`the lockfile's source ${show(entry.source)} isn't an absolute folder path`)
  // The real folder: policy and the "inside the project" check must judge the one that is read.
  return { kind: "local", path: await realpath(entry.source).catch(() => refuse(`${show(entry.source)} isn't there any more`)) }
}

const validRef = (ref: string) => ref !== "" && !ref.startsWith("-") && !/[\s\x00-\x1f\x7f]/.test(ref)

/** Another repository a marketplace points at. */
function pluginSource(source: Exclude<KeteBundle.PluginSource, string>): { source: KeteSkillSource.Source & { kind: "git" }; ref?: string; path: string } {
  const ref = source.sha ?? source.ref
  if (ref !== undefined && !validRef(ref)) refuse(`the marketplace gives ${show(ref)} as a ref, which isn't one`)
  const url =
    source.source === "github" && source.repo !== undefined
      ? /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(source.repo)
        ? `https://github.com/${source.repo}`
        : refuse(`${show(source.repo)} isn't a GitHub repository`)
      : ["url", "git-subdir"].includes(source.source) && source.url !== undefined
        ? source.url
        : refuse(`the marketplace gets this bundle from ${show(source.source)}, which ${Brand.displayName} doesn't support`)
  return {
    source: { kind: "git", url: KeteSkillSource.gitUrl(url) },
    ...(ref === undefined ? {} : { ref }),
    path: source.path === undefined ? "" : KeteBundlePlan.relative(source.path, "the marketplace"),
  }
}

interface Prepared {
  readonly plan: KeteBundlePlan.Plan
  readonly commit?: string
  /** Where the files came from, when not the marketplace itself. */
  readonly from?: string
  /** The policy wants a person's yes for the bundle's own repository. */
  readonly force: boolean
}

async function prepare(deps: Deps, workspace: Workspace, scope: Scope, marketplace: KeteBundleLock.Marketplace, name: string): Promise<Prepared> {
  const opened = await open(deps, workspace, await sourceOf(marketplace), marketplace.ref)
  const manifest = await readMarketplace(opened.folder)
  const raw = manifest.plugins.find((item) => at(item, ["name"]) === name)
  if (raw === undefined) return refuse(`${show(manifest.name)} has no bundle called ${show(name)}`)
  const entry = KeteBundlePlan.decode(KeteBundle.Plugin, raw, `${show(name)} in ${show(manifest.name)}`)
  let { folder, commit } = opened
  let from: string | undefined
  let force = false
  let sub: string
  if (typeof entry.source === "string") {
    sub = [manifest.metadata?.pluginRoot ?? "", entry.source].map((part) => KeteBundlePlan.relative(part, "the marketplace")).filter(Boolean).join("/")
  } else {
    const other = pluginSource(entry.source)
    force = await policyGate(deps, other.source, "bundle.install", "bundles")
    const second = { ...workspace, clone: path.join(workspace.root, "plugin") }
    commit = await fetchGit(deps, second, other.source, other.ref)
    folder = second.clone
    from = KeteSkillSource.display(other.source)
    sub = other.path
  }
  const root = path.join(folder, ...sub.split("/"))
  if (sub !== "") {
    const [real, base] = await Promise.all([realpath(root), realpath(folder)]).catch(() => refuse(`${show(sub)} is not in the marketplace`))
    if (!inside(base, real)) refuse(`${show(sub)} leaves the marketplace's folder`)
    if (!(await stat(root)).isDirectory()) refuse(`${show(sub)} is not a folder`)
  }
  const plan = KeteBundlePlan.make({
    entry,
    items: await collect(root, RULES),
    // In a project the path is relative, so the config can be committed and folder trust can hash the scripts.
    root: scope.project ? `${Brand.projectDirectory}/bundles/${name}` : path.join(scope.dir, "bundles", name),
  })
  if (plan.skills.size + plan.files.length + plan.hooks.length + Object.keys(plan.mcp).length === 0)
    refuse(`${show(name)} has nothing ${Brand.displayName} can install${plan.skipped.length ? ` (${plan.skipped.join("; ")})` : ""}`)
  return { plan, ...(commit === undefined ? {} : { commit }), ...(from === undefined ? {} : { from }), force }
}

// ---- the approval ----

/** Items of "Left out" shown; the bundle decides how many there are. */
const MAX_LEFT_OUT = 20

/** What matters most comes last, next to the question: a long list must not push it out of view. */
function describe(deps: Deps, plan: KeteBundlePlan.Plan, label: string, changes?: ReturnType<typeof KeteSkillLock.diff>) {
  const line = (text: string) => deps.out(`${text}\n`)
  line(label)
  if (plan.description) line(`  ${show(plan.description)}`)
  const names = (what: string, values: readonly string[]) => {
    if (values.length > 0) line(`  ${values.length} ${what}: ${show(values.join(", "))}`)
  }
  names("skills", [...plan.skills.keys()])
  names("agents", plan.agents)
  names("commands", plan.commands)
  if (plan.skipped.length > 0) line("  Left out:")
  for (const item of plan.skipped.slice(0, MAX_LEFT_OUT)) line(`    ${item}`)
  if (plan.skipped.length > MAX_LEFT_OUT) line(`    and ${plan.skipped.length - MAX_LEFT_OUT} more`)
  if (changes) {
    line(`  Files: ${changes.added.length} added, ${changes.changed.length} changed, ${changes.removed.length} removed`)
    // By name: a hook's command line stays the same when the script it runs changes.
    for (const kind of ["added", "changed"] as const)
      for (const file of changes[kind]) line(`    ${kind}: ${show(file)}`)
  }
  if (plan.hooks.length > 0) line("  Hooks, which run on their own:")
  for (const { event, hook } of plan.hooks) {
    const notes = [hook.match ? `on ${String(hook.match)}` : "", hook.network === true ? "NETWORK" : "", hook.sandbox === false ? "OUTSIDE THE SANDBOX" : ""]
    line(`    ${event}${notes.filter(Boolean).map((note) => ` [${show(note)}]`).join("")}: ${show(String(hook.command))}`)
  }
  const servers = Object.entries(plan.mcp)
  if (servers.length > 0) line("  MCP servers, which start with a session:")
  // The whole entry: its environment and headers say what it is given, not only what it runs.
  for (const [name, server] of servers) line(`    ${show(name)}: ${show(JSON.stringify(server))}`)
  if (plan.shell.length > 0) line("  Shell commands its commands run when you use them:")
  for (const item of plan.shell) line(`    /${show(item.command)}: ${show(item.line)}`)
  if (plan.grants.length > 0) line("  What its agents and commands set (these permissions come after yours):")
  for (const grant of plan.grants) line(`    ${show(grant)}`)
}

/** In the question itself, so no amount of text above it can hide how much would run. */
const adds = (plan: KeteBundlePlan.Plan) => {
  const count = (value: number, what: string) => `${value} ${what}${value === 1 ? "" : "s"}`
  return `${count(plan.hooks.length, "hook")}, ${count(Object.keys(plan.mcp).length, "MCP server")}, ${count(plan.shell.length, "shell command")} and ${count(plan.grants.length, "permission")}, all listed above`
}

// ---- writing and removing ----

const filesOf = (plan: KeteBundlePlan.Plan) => [...[...plan.skills.values()].flat(), ...plan.files]
const hashOf = (file: string) => readFile(file).then(sha256, () => undefined)

async function write(scope: Scope, bundle: string, files: readonly KeteBundlePlan.File[]) {
  for (const file of files) {
    const destination = await target(scope, bundle, file.to)
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
    const temporary = `${destination}.${randomUUID()}.tmp`
    await writeFile(temporary, file.data, { mode: file.executable ? 0o700 : 0o600, flag: "wx" })
    await KeteSkillLock.renameRetry(temporary, destination).catch(async (error: unknown) => {
      await rm(temporary, { force: true })
      throw error
    })
  }
}

/** Removes files still as installed, and folders that leaves empty; returns the edited ones, which stay. */
async function removeFiles(scope: Scope, bundle: string, files: Readonly<Record<string, string>>) {
  const resolved = await Promise.all(Object.entries(files).map(async ([to, hash]) => ({ to, hash, file: await target(scope, bundle, to) })))
  const kept: string[] = []
  for (const { to, hash, file } of resolved) {
    const current = await hashOf(file)
    if (current === undefined) continue
    if (current !== hash) {
      kept.push(to)
      continue
    }
    await rm(file, { force: true })
    // rmdir only removes an empty folder; the scope's own `skills/`, `agents/`… stay.
    for (let folder = path.dirname(file); path.dirname(folder) !== scope.dir && inside(scope.dir, folder); folder = path.dirname(folder))
      if (!(await rmdir(folder).then(() => true, () => false))) break
  }
  return kept
}

const lockEntry = (deps: Deps, marketplace: KeteBundleLock.Entry["marketplace"], found: Prepared, config: string): KeteBundleLock.Entry => ({
  marketplace,
  ...(found.plan.version === undefined ? {} : { version: found.plan.version }),
  ...(found.commit === undefined ? {} : { commit: found.commit }),
  files: Object.fromEntries(filesOf(found.plan).map((file) => [file.to, sha256(file.data)])),
  config,
  hooks: found.plan.hooks,
  mcp: found.plan.mcp,
  installedAt: (deps.now?.() ?? new Date()).toISOString(),
})

const notInJobs = (deps: Deps) => {
  if (KeteJobMode.enabled(deps.env)) refuse("bundles can't be installed in a job")
}

/** Names already taken in the scope that the bundle would need. */
async function clashes(deps: Deps, scope: Scope, plan: KeteBundlePlan.Plan, config: Config, own?: KeteBundleLock.Entry) {
  const org = await deps.orgSkills()
  const skills: string[] = []
  for (const name of plan.skills.keys()) {
    if (own && Object.keys(own.files).some((file) => file.startsWith(`skills/${name}/`))) continue
    if (org.has(name) || (await exists(path.join(scope.dir, "skills", name))) || (await exists(path.join(scope.dir, "skill", name)))) skills.push(name)
  }
  const servers = config.value.mcp?.servers ?? {}
  const mcp = Object.keys(plan.mcp).filter((name) => Object.hasOwn(servers, name) && !(own && Object.hasOwn(own.mcp, name)))
  // Agents, commands and the bundle's own files sit in folders of its name: taken only if someone else made them.
  const files: string[] = []
  for (const file of plan.files) if (!(own && Object.hasOwn(own.files, file.to)) && (await exists(await target(scope, plan.name, file.to)))) files.push(file.to)
  return { skills, mcp, files }
}

function without(plan: KeteBundlePlan.Plan, taken: Awaited<ReturnType<typeof clashes>>): KeteBundlePlan.Plan {
  const stay = (kind: "agents" | "commands") => plan[kind].filter((id) => !taken.files.includes(`${kind}/${id}.md`))
  return {
    ...plan,
    skills: new Map([...plan.skills].filter(([name]) => !taken.skills.includes(name))),
    mcp: Object.fromEntries(Object.entries(plan.mcp).filter(([name]) => !taken.mcp.includes(name))),
    agents: stay("agents"),
    commands: stay("commands"),
    files: plan.files.filter((file) => !taken.files.includes(file.to)),
  }
}

const describeClashes = (taken: Awaited<ReturnType<typeof clashes>>) =>
  [...taken.skills.map((name) => `skill ${name}`), ...taken.mcp.map((name) => `MCP server ${name}`), ...taken.files].map(show)

// ---- subcommands ----

const local = async (scope: Scope, source: KeteSkillSource.Source) =>
  scope.project && source.kind === "local" && !inside(await realpath(scope.base), source.path)

export function install(deps: Deps, spec: string, options: Options & { readonly skipExisting: boolean }) {
  return guard(deps, async () => {
    notInJobs(deps)
    const [, name = "", from = ""] = /^([^@]+)@([^@]+)$/.exec(spec) ?? []
    if (!KeteSkillSource.validName(name) || !KeteSkillSource.validName(from)) refuse(`write it as <bundle>@<marketplace>, like kete-loom@kete-loom`)
    const { marketplaces } = await readLock(await scopeFor(deps, false))
    if (!Object.hasOwn(marketplaces, from)) refuse(`no marketplace called ${from}; add it with \`${cli} bundle marketplace add <source>\``)
    const marketplace = marketplaces[from]!
    const force = await policyGate(deps, await sourceOf(marketplace), "bundle.install", "bundles")
    const scope = await scopeFor(deps, options.project)
    if (Object.hasOwn((await readLock(scope)).bundles, name)) refuse(`${name} is already installed; run \`${cli} bundle update ${name}\``)
    await withWorkspace(deps, async (workspace) => {
      const found = await prepare(deps, workspace, scope, marketplace, name)
      const config = await readConfig(scope, await configName(scope))
      const taken = await clashes(deps, scope, found.plan, config)
      const names = describeClashes(taken)
      if (names.length > 0 && !options.skipExisting)
        refuse(`already there: ${names.join(", ")}\nNothing was changed. Pass --skip-existing to install the rest and keep yours`)
      const plan = without(found.plan, taken)
      describe(deps, plan, `Bundle ${name}${plan.version ? ` ${show(plan.version)}` : ""} from ${from} (${show(found.from ?? marketplace.source)}${found.commit ? ` at ${found.commit.slice(0, 12)}` : ""})\n  into ${show(scope.dir)}`)
      if (names.length > 0) deps.out(`  Kept as they are: ${names.join(", ")}\n`)
      if (scope.project && config.value.kete === undefined && plan.hooks.length > 0)
        deps.out(`  This gives ${config.name} its own "kete" settings, which replace your global ones in this project (hooks add up).\n`)
      await approve(deps, `Install ${name}, with ${adds(plan)}?`, { yes: options.yes, force: force || found.force })
      // Checked again: the question may stay open a long time.
      await scopeFor(deps, options.project)
      const late = describeClashes(await clashes(deps, scope, plan, await readConfig(scope, config.name)))
      if (late.length > 0) refuse(`${late.join(", ")} appeared while you were asked; nothing was changed`)
      const entry = lockEntry(deps, { name: from, ...marketplace }, { ...found, plan }, config.name)
      await KeteBundleLock.update(scope.dir, (lock) => void (lock.bundles[name] = entry))
      try {
        await write(scope, name, filesOf(plan))
        await writeConfig(scope, config, withEntries(config.text, entry))
      } catch (error) {
        throw new Error(`${name} is only partly installed (${error instanceof Error ? error.message : String(error)}); run \`${cli} bundle remove ${name}${scope.project ? " --project" : ""}\` to clean up`)
      }
      deps.out(`Installed ${name}. New sessions have it.\n`)
    })
  })
}

export function list(deps: Deps, options: Pick<Options, "project">) {
  return guard(deps, async () => {
    const { bundles } = await readLock(await scopeFor(deps, options.project))
    if (Object.keys(bundles).length === 0) return void deps.out(`No bundles installed here. Install one with \`${cli} bundle install <bundle>@<marketplace>\`.\n`)
    for (const [name, entry] of Object.entries(bundles)) {
      const skills = new Set(Object.keys(entry.files).flatMap((file) => /^skills\/([^/]+)\//.exec(file)?.[1] ?? [])).size
      const count = (kind: string) => Object.keys(entry.files).filter((file) => file.startsWith(`${kind}/`)).length
      const parts = [`${skills} skills`, `${count("agents")} agents`, `${count("commands")} commands`, `${entry.hooks.length} hooks`, `${Object.keys(entry.mcp).length} MCP servers`]
      deps.out(`${show(name)}${entry.version ? `  ${show(entry.version)}` : ""}  ${show(entry.marketplace.name)}${entry.commit ? ` @ ${show(entry.commit.slice(0, 12))}` : ""}  ${parts.filter((part) => !part.startsWith("0 ")).join(", ")}\n`)
    }
  })
}

function installed(bundles: KeteBundleLock.Lock["bundles"], name: string) {
  if (!KeteSkillSource.validName(name) || !Object.hasOwn(bundles, name)) return refuse(`${show(name)} isn't installed in this scope`)
  return bundles[name]!
}

const reportKept = (deps: Deps, kept: readonly string[], why: string) => {
  if (kept.length > 0) deps.out(`  ${why}:\n${kept.map((item) => `    ${show(item)}\n`).join("")}`)
}

export function remove(deps: Deps, name: string, options: Options) {
  return guard(deps, async () => {
    const scope = await scopeFor(deps, options.project)
    const entry = installed((await readLock(scope)).bundles, name)
    // Every path is checked before the first removal.
    for (const file of Object.keys(entry.files)) await target(scope, name, file)
    const config = entry.config === undefined ? undefined : await readConfig(scope, entry.config)
    await approve(deps, `Remove ${name}?`, { yes: options.yes, force: false })
    // The config first: a hook whose script is gone would block every tool call.
    const next = config && withoutEntries(config.text, entry)
    if (config && next) await writeConfig(scope, config, next.text)
    const kept = await removeFiles(scope, name, entry.files)
    await KeteBundleLock.update(scope.dir, (lock) => void delete lock.bundles[name])
    reportKept(deps, kept, "Kept, since you edited them")
    reportKept(deps, next?.kept ?? [], `Not found as installed in ${entry.config}, so not touched`)
    deps.out(`Removed ${name}.\n`)
  })
}

export async function update(deps: Deps, name: string | undefined, options: Options) {
  let names: string[] = []
  const read = await guard(deps, async () => {
    notInJobs(deps)
    const { bundles } = await readLock(await scopeFor(deps, options.project))
    if (name !== undefined) installed(bundles, name)
    names = name === undefined ? Object.keys(bundles) : [name]
    if (names.length === 0) deps.out("No bundles installed here.\n")
  })
  let code = read
  for (const item of names) code = Math.max(code, await guard(deps, () => updateOne(deps, item, options)))
  return code
}

async function updateOne(deps: Deps, name: string, options: Options) {
  const scope = await scopeFor(deps, options.project)
  const entry = installed((await readLock(scope)).bundles, name)
  const source = await sourceOf(entry.marketplace)
  // A project's lock comes with its repository: taking files from elsewhere on this machine is the person's call.
  const force = (await policyGate(deps, source, "bundle.install", "bundles")) || (await local(scope, source))
  await withWorkspace(deps, async (workspace) => {
    const found = await prepare(deps, workspace, scope, entry.marketplace, name)
    if (found.plan.version !== undefined ? found.plan.version === entry.version : found.commit !== undefined && found.commit === entry.commit)
      return void deps.out(`${name} is up to date${entry.version ? ` (${show(entry.version)})` : ""}.\n`)
    const config = await readConfig(scope, entry.config ?? (await configName(scope)))
    const taken = await clashes(deps, scope, found.plan, config, entry)
    const plan = without(found.plan, taken)
    const files = filesOf(plan)
    const next = lockEntry(deps, entry.marketplace, { ...found, plan }, config.name)
    const changes = KeteSkillLock.diff(entry.files, next.files)
    const edited: string[] = []
    for (const [file, hash] of Object.entries(entry.files)) {
      const current = await hashOf(await target(scope, name, file))
      if (current !== undefined && current !== hash) edited.push(file)
    }
    describe(deps, plan, `Update ${name} ${show(entry.version ?? entry.commit?.slice(0, 12) ?? "?")} -> ${show(plan.version ?? found.commit?.slice(0, 12) ?? "?")} from ${show(found.from ?? entry.marketplace.source)}`, changes)
    reportKept(deps, edited, "You edited these, so they stay as they are")
    reportKept(deps, describeClashes(taken), "Not installed, since the names are taken")
    await approve(deps, `Update ${name}, with ${adds(plan)}?`, { yes: options.yes, force: force || found.force })
    await scopeFor(deps, options.project)
    // Entries both versions have are left alone, so one the person removed or changed stays that way.
    const both = (hook: KeteBundleLock.AddedHook, other: KeteBundleLock.Entry) => other.hooks.some((item) => same(item, hook))
    const old = { hooks: entry.hooks.filter((hook) => !both(hook, next)), mcp: Object.fromEntries(Object.entries(entry.mcp).filter(([key, server]) => !same(server, next.mcp[key]))) }
    const cleared = withoutEntries(config.text, old)
    const present = parsed(cleared.text).mcp?.servers ?? {}
    const fresh = {
      hooks: next.hooks.filter((hook) => !both(hook, entry)),
      mcp: Object.fromEntries(Object.entries(next.mcp).filter(([key, server]) => !same(server, entry.mcp[key]) && !Object.hasOwn(present, key))),
    }
    // The lock covers both versions until the old one's files are gone, so an interrupted update can be removed.
    await KeteBundleLock.update(scope.dir, (lock) => void (lock.bundles[name] = { ...next, files: { ...entry.files, ...next.files } }))
    await write(scope, name, files.filter((file) => !edited.includes(file.to) && entry.files[file.to] !== next.files[file.to]))
    await writeConfig(scope, config, withEntries(cleared.text, fresh))
    await removeFiles(scope, name, Object.fromEntries(changes.removed.map((file) => [file, entry.files[file]!])))
    await KeteBundleLock.update(scope.dir, (lock) => void (lock.bundles[name] = next))
    reportKept(deps, cleared.kept, `Changed or removed by you in ${config.name}, so not touched`)
    deps.out(`Updated ${name}.\n`)
  })
}

export function marketplaceAdd(deps: Deps, input: { readonly source: string; readonly ref?: string }) {
  return guard(deps, async () => {
    notInJobs(deps)
    const source = await KeteSkillSource.parse(input.source, deps.cwd)
    if (input.ref !== undefined && (source.kind !== "git" || !validRef(input.ref))) refuse("--ref must be a branch, tag or commit of a git source")
    await policyGate(deps, source, "bundle.install", "bundles")
    const scope = await scopeFor(deps, false)
    const { marketplaces } = await readLock(scope)
    await withWorkspace(deps, async (workspace) => {
      const manifest = await readMarketplace((await open(deps, workspace, source, input.ref)).folder)
      const name = manifest.name
      if (!KeteSkillSource.validName(name)) refuse(`${show(JSON.stringify(name))} isn't a usable marketplace name`)
      const entry: KeteBundleLock.Marketplace = { source: KeteSkillSource.display(source), git: source.kind === "git", ...(input.ref === undefined ? {} : { ref: input.ref }) }
      if (Object.hasOwn(marketplaces, name) && !same(marketplaces[name], entry))
        refuse(`a marketplace called ${name} is already added from ${show(marketplaces[name]!.source)}; remove it first`)
      await KeteBundleLock.update(scope.dir, (lock) => void (lock.marketplaces[name] = entry))
      const plugins = pluginNames(manifest)
      deps.out(`Added marketplace ${name} (${show(entry.source)}) with ${plugins.length} ${plugins.length === 1 ? "bundle" : "bundles"}:\n`)
      for (const plugin of plugins) deps.out(`  ${show(plugin)}@${name}\n`)
    })
  })
}

/** What is added and installed for the person, for the TUI's list. Names are safe to show. */
export async function overview(deps: Deps) {
  const { marketplaces, bundles } = await readLock(await scopeFor(deps, false))
  return {
    marketplaces: Object.entries(marketplaces).map(([name, entry]) => ({ name: show(name), source: show(entry.source) })),
    bundles: Object.entries(bundles).map(([name, entry]) => ({
      name: show(name),
      marketplace: show(entry.marketplace.name),
      ...(entry.version === undefined ? {} : { version: show(entry.version) }),
    })),
  }
}

/** The names of the bundles an added marketplace has now that can be installed. */
export async function browse(deps: Deps, name: string) {
  notInJobs(deps)
  const { marketplaces } = await readLock(await scopeFor(deps, false))
  if (!Object.hasOwn(marketplaces, name)) refuse(`no marketplace called ${show(name)}`)
  const entry = marketplaces[name]!
  const source = await sourceOf(entry)
  await policyGate(deps, source, "bundle.install", "bundles")
  return withWorkspace(deps, async (workspace) =>
    pluginNames(await readMarketplace((await open(deps, workspace, source, entry.ref)).folder)).filter(KeteSkillSource.validName),
  )
}

export function marketplaceList(deps: Deps) {
  return guard(deps, async () => {
    const entries = Object.entries((await readLock(await scopeFor(deps, false))).marketplaces)
    if (entries.length === 0) return void deps.out(`No marketplaces. Add one with \`${cli} bundle marketplace add <source>\`.\n`)
    for (const [name, entry] of entries) deps.out(`${show(name)}  ${show(entry.source)}${entry.ref ? ` (${show(entry.ref)})` : ""}\n`)
  })
}

export function marketplaceRemove(deps: Deps, name: string) {
  return guard(deps, async () => {
    const scope = await scopeFor(deps, false)
    const { marketplaces, bundles } = await readLock(scope)
    if (!Object.hasOwn(marketplaces, name)) refuse(`no marketplace called ${show(name)}`)
    await KeteBundleLock.update(scope.dir, (lock) => void delete lock.marketplaces[name])
    const left = Object.entries(bundles).filter(([, entry]) => entry.marketplace.name === name).map(([bundle]) => bundle)
    deps.out(`Removed marketplace ${name}.${left.length ? ` Its bundles stay installed: ${show(left.join(", "))}.` : ""}\n`)
  })
}
