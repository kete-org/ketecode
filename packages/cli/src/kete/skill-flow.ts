// `kete skill add|list|update|remove` (docs/tasks/2026-10-17-kete-skill-commands): skills installed from a
// git repository, a local folder or the Kete marketplace (docs/platform/marketplace-v1.md) into
// `.kete/skills/<name>/` (or the global config's `skills/`), pinned to a commit or version in `skills.lock.json`. Everything touching the machine goes through `Deps`, so tests run
// the real flows on temporary folders and real `git` fixtures.
//
// This installs third-party instructions and scripts, so: the source is fetched without running anything
// (no repo hooks, submodules, LFS smudge or credential prompts); only regular files are accepted
// (symlinks, `..` paths and a `.git` folder never are); the person sees every file, scripts marked,
// before anything is written; nothing is written without a yes; files are written without the
// executable bit; and an organization policy (`skill.install`) can deny a source or force the question.
//
// Fetching, reading the folder, the policy and the question are ./source-fetch.ts, shared with `kete bundle`.
// The CLI can't import @opencode/core: util's `frontmatter` mirrors core's front-matter rules, keep them in step.
// Exit codes (as kete trust): 0 done, 1 failed (git, I/O), 2 refused or bad input; a refusal writes nothing.

export * as KeteSkillFlow from "./skill-flow"

import { randomUUID } from "node:crypto"
import { lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { Brand } from "@opencode/util/kete/brand"
import { KeteMarketplace, MarketplaceError } from "@opencode/util/kete/marketplace"
import { KeteRedact } from "@opencode/util/kete/redact"
import { KeteSkillLock } from "@opencode/util/kete/skill-lock"
import { KeteSkillSource } from "@opencode/util/kete/skill-source"
import { KeteSyncSkills } from "@opencode/util/kete/sync/skills"
import { ReleaseVerify } from "./release-verify"
import {
  approve,
  collect,
  EXIT,
  exists,
  fetchGit,
  hashesOf,
  inside,
  isLink,
  isScript,
  policyGate,
  refuse,
  Refused,
  remoteCommit,
  sha256,
  show,
  withWorkspace,
  type FetchDeps,
  type Item,
  type ConfirmDeps,
  type PolicyDeps,
  type Rules,
  type Workspace,
} from "./source-fetch"

export { EXIT, type PolicyInput } from "./source-fetch"

export interface Deps extends FetchDeps, ConfirmDeps, PolicyDeps {
  readonly cwd: string
  /** The global config directory (`~/.config/kete`). */
  readonly globalDir: string
  readonly err: (text: string) => void
  /** Slugs of the organization-synced skills (read-only). */
  readonly orgSkills: () => Promise<ReadonlySet<string>>
  /** The signed-in account's marketplace access, or why there is none (signed out, offline). */
  readonly marketplace: () => Promise<KeteMarketplace.Options | { readonly refused: string }>
  /** This build's version, for a marketplace version's `min_runtime_version`. */
  readonly version: string
  readonly now?: () => Date
}

export interface Options {
  readonly global: boolean
  readonly yes: boolean
}

const MAX_FILES = 256
const MAX_BYTES = 10 * 1024 * 1024
const cli = Brand.cliName

/** Marketplace answers that are a no, not a failure to get one. */
const MARKETPLACE_REFUSALS = new Set(["unauthorized", "forbidden", "blocked", "not_found"])

/** Runs one subcommand's work: a refusal is exit 2, anything else exit 1; messages never carry credentials. */
async function guard(deps: Deps, work: () => Promise<void>): Promise<number> {
  try {
    await work()
    return EXIT.ok
  } catch (error) {
    const message = KeteRedact.text(error instanceof Error ? error.message : String(error))
    const refused =
      error instanceof Refused ||
      error instanceof KeteSkillSource.SourceError ||
      (error instanceof MarketplaceError && MARKETPLACE_REFUSALS.has(error.code))
    deps.err(`${cli} skill: ${message.split(/\r?\n/).map(show).join("\n")}\n`)
    return refused ? EXIT.refused : EXIT.failed
  }
}

const scopeOf = (deps: Deps, options: Pick<Options, "global">) => (options.global ? deps.globalDir : path.join(deps.cwd, Brand.projectDirectory))
const skillsOf = (scope: string) => path.join(scope, "skills")
/**
 * The scope to install into. A project's `.kete`, `.kete/skills` and lockfile come from the repository, so a
 * symlink there (`.kete/skills -> ../../../.config`) would aim an install, update or remove at folders outside
 * the project: refuse symlinks and anything that resolves outside it. The global scope is the person's own.
 */
async function scopeFor(deps: Deps, options: Pick<Options, "global">) {
  const scope = scopeOf(deps, options)
  if (options.global) return scope
  for (const file of [scope, skillsOf(scope), KeteSkillLock.file(scope)])
    if (await isLink(file)) refuse(`${show(file)} is a symlink; ${cli} only installs skills into a real folder inside the project`)
  const [root, real] = await Promise.all([realpath(deps.cwd), realpath(scope).catch(() => undefined)])
  if (real !== undefined && !real.startsWith(root + path.sep)) refuse(`${show(scope)} resolves outside the project`)
  return scope
}

/** `skills/<name>` in the scope; a symlink there is refused (update would read through it). */
async function targetFor(scope: string, name: string) {
  const target = path.join(skillsOf(scope), name)
  if (await isLink(target)) refuse(`${show(target)} is a symlink; not touching it`)
  return target
}

// ---- policy and confirmation ----

// ---- reading a skill folder ----

/** Refuses a file path that could leave the skill's folder or pose as one of its own files. */
function checkPath(rel: string) {
  if (rel !== "SKILL.md" && KeteSyncSkills.safeRelative(rel) === undefined) refuse(`${show(rel)} is not an allowed path in a skill`)
}

interface Prepared {
  readonly name: string
  readonly description?: string
  readonly items: readonly Item[]
  readonly hashes: Record<string, string>
  readonly commit?: string
  readonly version?: string
  /** What the publisher or the marketplace says about it, for the review. */
  readonly notes?: readonly string[]
}

// ---- marketplace ----

interface Release {
  readonly api: KeteMarketplace.Options
  readonly skill: KeteMarketplace.Skill
  readonly version: string
}

/** The version `ref` names (default: the latest), if this person and this build may install it. Downloads no files. */
async function resolveRelease(deps: Deps, source: KeteSkillSource.Source & { kind: "marketplace" }, ref: string | undefined): Promise<Release> {
  const access = await deps.marketplace()
  if ("refused" in access) return refuse(access.refused)
  const api = { ...access, signal: deps.signal }
  const skill = await KeteMarketplace.skill(api, source.slug)
  if (skill.policy !== "allowed")
    refuse(
      skill.policy === "denied"
        ? `your organization's policy doesn't allow installing ${source.slug}`
        : `your organization's policy requires approval for ${source.slug}; ask an administrator to install it for your organization`,
    )
  const version = ref ?? skill.latest_version
  const listed = skill.versions.find((item) => item.version === version)
  if (!listed) return refuse(`${source.slug} has no version ${version}; the latest is ${skill.latest_version}`)
  const needs = listed.min_runtime_version
  // A development build's version isn't a release one, so there is nothing to compare.
  if (needs !== null && ReleaseVerify.isVersion(deps.version) && ReleaseVerify.compareVersions(deps.version, needs) < 0)
    refuse(`${source.slug} ${version} needs ${Brand.displayName} ${needs} or newer (this is ${deps.version}); run \`${cli} upgrade\``)
  return { api, skill, version }
}

const deprecation = (skill: KeteMarketplace.Skill) =>
  skill.deprecated ? [`Deprecated${skill.deprecation_note ? `: ${skill.deprecation_note}` : ""}`] : []

// Names Windows would write somewhere else: `a:b` is a stream of `a`, a trailing dot or space is dropped, and
// `con`, `nul`, `com1`… (with any extension) are devices.
const UNPORTABLE = /[<>:"|?*\\\x00-\x1f\x7f]|[. ](\/|$)|(^|\/)(con|prn|aux|nul|(com|lpt)[0-9¹²³])(\.|\/|$)/i

/** Downloads a release and turns it into the files to review and write, under the same rules as a folder's. */
async function download({ api, skill, version }: Release, name: string | undefined): Promise<Prepared> {
  const files = await KeteMarketplace.files(api, skill.slug, version)
  if (files.content_hash !== skill.versions.find((item) => item.version === version)?.content_hash)
    throw new Error(`the marketplace sent files that don't match ${skill.slug} ${version}`)
  const seen = new Set(["skill.md"])
  const extra = files.files.map((file): Item => {
    if (UNPORTABLE.test(file.path)) refuse(`${show(file.path)} is not an allowed path in a skill`)
    checkPath(file.path)
    // Upper then lower folds what case-insensitive disks do and toLowerCase alone doesn't (`ſKILL.md` is SKILL.md, ß is ss).
    const key = file.path.normalize("NFC").toUpperCase().toLowerCase()
    if (seen.has(key)) refuse(`${show(file.path)} is in the skill twice`)
    seen.add(key)
    const data = Buffer.from(file.content)
    return { rel: file.path, data, script: isScript(file.path, data, file.executable) }
  })
  const text = KeteMarketplace.skillMd(skill, files.definition.instructions)
  // What the model will be told, which isn't the summary when the instructions bring their own front matter.
  const front = KeteSkillSource.frontmatter(text)
  if (front.name !== undefined && front.name !== skill.slug) refuse(`${skill.slug} calls itself ${show(JSON.stringify(front.name))} in its SKILL.md`)
  const items = [{ rel: "SKILL.md", data: Buffer.from(text), script: false }, ...extra]
  const installAs = name ?? skill.slug
  if (!KeteSkillSource.validName(installAs)) refuse(`${show(JSON.stringify(installAs))} isn't a usable skill name; pass --name`)
  const needs = files.requirements
  const declared = (label: string, values: readonly string[]) => (values.length > 0 ? [`${label}: ${values.join(", ")}`] : [])
  return {
    name: installAs,
    description: front.description,
    items,
    hashes: hashesOf(items),
    version,
    notes: [
      ...deprecation(skill),
      ...declared("Needs permission for", needs.permissions),
      ...declared("Runs", needs.commands.map((item) => item.command)),
      ...declared("Contacts", needs.network),
      ...declared("Asks for secrets", needs.secrets.map((item) => item.name)),
    ],
  }
}

const RULES: Rules = { what: "skill", maxFiles: MAX_FILES, maxBytes: MAX_BYTES, checkPath }

/** Fetches (git) or opens (local) the source, finds the skill folder and validates it. */
async function prepare(
  deps: Deps,
  workspace: Workspace,
  source: KeteSkillSource.Source,
  input: { path?: string; ref?: string; name?: string },
): Promise<Prepared> {
  if (source.kind === "marketplace") return download(await resolveRelease(deps, source, input.ref), input.name)
  let base: string
  let commit: string | undefined
  if (source.kind === "git") {
    commit = await fetchGit(deps, workspace, source, input.ref)
    base = workspace.clone
  } else {
    base = source.path
  }
  let folder = base
  const sub = input.path
  if (sub !== undefined) {
    if (KeteSyncSkills.safeRelative(sub) === undefined) refuse(`--path ${show(sub)} must be a folder path inside the source`)
    folder = path.join(base, sub)
    const [real, inside] = await Promise.all([realpath(folder), realpath(base)]).catch(() => refuse(`${show(sub)} is not in the source`))
    if (!real.startsWith(inside + path.sep)) refuse(`${show(sub)} leaves the source folder`)
    if (!(await stat(folder)).isDirectory()) refuse(`${show(sub)} is not a folder`)
  }
  const items = await collect(folder, RULES)
  const skill = items.find((item) => item.rel === "SKILL.md")
  if (!skill) return refuse(`no SKILL.md at the top of ${input.path !== undefined ? show(input.path) : "the source"}`)
  const front = KeteSkillSource.frontmatter(skill.data.toString("utf8"))
  const fallback = path.basename(input.path !== undefined ? folder : source.kind === "local" ? source.path : KeteSkillSource.policyResource(source))
  const name = input.name ?? front.name ?? fallback
  if (!KeteSkillSource.validName(name))
    refuse(`${show(JSON.stringify(name))} isn't a usable skill name (lower-case letters, digits, . _ -; up to 64); pass --name`)
  return { name, description: front.description, items, hashes: hashesOf(items), commit }
}

function describeFiles(deps: Deps, items: readonly Item[], only?: readonly string[]) {
  for (const item of items) {
    if (only && !only.includes(item.rel)) continue
    deps.out(`    ${show(item.rel)}  ${item.data.length} bytes${item.script ? "  [script]" : ""}\n`)
  }
}

function describeNotes(deps: Deps, found: Prepared) {
  for (const note of found.notes ?? []) deps.out(`  ${show(note)}\n`)
}

async function install(scope: string, name: string, items: readonly Item[]) {
  const staging = path.join(scope, `.kete-skill-tmp-${randomUUID()}`)
  const target = path.join(skillsOf(scope), name)
  await mkdir(staging, { recursive: true, mode: 0o700 })
  try {
    for (const item of items) {
      const destination = path.join(staging, ...item.rel.split("/"))
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 })
      // Never executable: running a skill's script then needs a shell command, which goes through the permission rules.
      // "wx": the staging folder is new, so an existing file means this disk folds two names into one.
      await writeFile(destination, item.data, { mode: 0o600, flag: "wx" })
    }
    await mkdir(skillsOf(scope), { recursive: true, mode: 0o700 })
    const old = path.join(scope, `.kete-skill-old-${randomUUID()}`)
    const hadOld = await rename(target, old).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return false
        throw error
      },
    )
    await KeteSkillLock.renameRetry(staging, target).catch(async (error: unknown) => {
      if (hadOld) await rename(old, target)
      throw error
    })
    if (hadOld) await rm(old, { recursive: true, force: true })
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}

/** The lockfile; one this version can't read is a refusal (never overwritten). */
const readLock = (scope: string) => KeteSkillLock.read(scope).catch((error: unknown) => refuse(error instanceof Error ? error.message : String(error)))

/** The lockfile's source, held to the same rules as `add` (someone may have edited the file). */
function sourceOf(entry: KeteSkillLock.Entry): KeteSkillSource.Source {
  const published = KeteSkillSource.marketplace(entry.source)
  if (published) {
    if (entry.ref !== undefined && !KeteMarketplace.validVersion(entry.ref)) refuse(`the lockfile's ref ${show(entry.ref)} isn't a version`)
    return published
  }
  if (entry.commit === undefined) {
    if (!path.isAbsolute(entry.source)) refuse(`the lockfile's source ${show(entry.source)} isn't an absolute folder path`)
    return { kind: "local", path: entry.source }
  }
  if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(entry.commit)) refuse(`the lockfile's commit ${show(entry.commit)} isn't a commit id`)
  return { kind: "git", url: KeteSkillSource.gitUrl(entry.source) }
}

/** A ref that can't move: a full commit id, or any version of a marketplace skill. */
const pinned = (entry: KeteSkillLock.Entry) =>
  KeteSkillSource.pinned(entry.ref) || (entry.ref !== undefined && entry.source.startsWith("marketplace:"))

function flagChecks(source: KeteSkillSource.Source, input: { ref?: string; path?: string; name?: string }) {
  if (input.ref !== undefined && (input.ref.startsWith("-") || input.ref === "")) refuse("--ref must be a branch, tag or commit")
  if (input.ref !== undefined && source.kind === "local") refuse("--ref only applies to a git source")
  if (source.kind === "marketplace" && input.ref !== undefined && !KeteMarketplace.validVersion(input.ref))
    refuse("--ref must be a version like 1.2.0 for a marketplace skill")
  if (source.kind === "marketplace" && input.path !== undefined) refuse("--path doesn't apply to a marketplace skill")
  if (input.path?.startsWith("-")) refuse("--path must be a folder path inside the source")
  if (input.name !== undefined && !KeteSkillSource.validName(input.name)) refuse("--name must be lower-case letters, digits, . _ -; up to 64")
}

// ---- subcommands ----

export function add(deps: Deps, input: { source: string; path?: string; ref?: string; name?: string }, options: Options) {
  return guard(deps, async () => {
    const source = await KeteSkillSource.parse(input.source, deps.cwd)
    flagChecks(source, input)
    const force = await policyGate(deps, source, "skill.install", "skills")
    const scope = await scopeFor(deps, options)
    const lock = await readLock(scope)
    await withWorkspace(deps, async (workspace) => {
      const found = await prepare(deps, workspace, source, input)
      if ((await deps.orgSkills()).has(found.name)) refuse(`${found.name} is a skill your organization manages; pick another name with --name`)
      if (lock.skills[found.name]) refuse(`${found.name} is already installed; run \`${cli} skill update ${found.name}\``)
      const target = await targetFor(scope, found.name)
      if (await exists(target)) refuse(`${show(target)} already exists and wasn't installed by ${cli}; pick another name with --name or remove it yourself`)
      deps.out(`Skill ${show(found.name)}${found.description ? `: ${show(found.description)}` : ""}\n`)
      deps.out(`  from ${show(KeteSkillSource.display(source))}${input.path ? ` (${show(input.path)})` : ""}${found.commit ? ` at ${found.commit}` : ""}${found.version ? ` at ${found.version}` : ""}\n`)
      deps.out(`  into ${show(target)}\n  ${found.items.length} ${found.items.length === 1 ? "file" : "files"}:\n`)
      describeFiles(deps, found.items)
      describeNotes(deps, found)
      if (found.items.some((item) => item.script))
        deps.out(`  Files marked [script] can run code if the agent is told to. They are installed without the executable bit.\n`)
      await approve(deps, `Install skill ${found.name}?`, { yes: options.yes, force })
      // Checked again: the question may stay open a long time, and the folders may change meanwhile.
      await scopeFor(deps, options)
      await targetFor(scope, found.name)
      if (await exists(target)) refuse(`${show(target)} appeared while you were asked; nothing was changed`)
      await install(scope, found.name, found.items)
      await KeteSkillLock.upsert(scope, found.name, {
        source: KeteSkillSource.display(source),
        ...(input.path !== undefined ? { path: input.path } : {}),
        ...(input.ref !== undefined ? { ref: input.ref } : {}),
        ...(found.commit !== undefined ? { commit: found.commit } : {}),
        ...(found.version !== undefined ? { version: found.version } : {}),
        files: found.hashes,
        installedAt: (deps.now?.() ?? new Date()).toISOString(),
      }).catch(async (error: unknown) => {
        await rm(target, { recursive: true, force: true })
        throw error
      })
      deps.out(`Installed ${show(found.name)}.\n`)
    })
  })
}

export function list(deps: Deps, options: Pick<Options, "global">) {
  return guard(deps, async () => {
    const scope = await scopeFor(deps, options)
    const lock = await readLock(scope)
    const tracked = Object.entries(lock.skills)
    const folders = async (directory: string) =>
      (await readdir(directory, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && !entry.name.startsWith(".")).map((entry) => entry.name)
    const local = [...new Set([...(await folders(skillsOf(scope))), ...(await folders(path.join(scope, "skill")))])].filter((name) => !lock.skills[name]).toSorted()
    const org = [...(await deps.orgSkills())].toSorted()
    if (tracked.length + local.length + org.length === 0) {
      deps.out(`No skills found. Install one with \`${cli} skill add <source>\`.\n`)
      return
    }
    for (const [name, entry] of tracked)
      deps.out(`${show(name)}  ${show(entry.source)}${entry.path ? ` (${show(entry.path)})` : ""}${entry.commit ? ` @ ${show(entry.commit.slice(0, 12))}` : ""}${entry.version ? ` @ ${show(entry.version)}` : ""}${pinned(entry) ? "  pinned" : ""}\n`)
    for (const name of local) deps.out(`${show(name)}  local (not tracked)\n`)
    for (const name of org) deps.out(`${show(name)}  org (read-only)\n`)
  })
}

export function remove(deps: Deps, name: string, options: Options) {
  return guard(deps, async () => {
    if (!KeteSkillSource.validName(name)) refuse(`${show(JSON.stringify(name))} isn't a skill name`)
    const scope = await scopeFor(deps, options)
    const lock = await readLock(scope)
    if (!lock.skills[name]) {
      if ((await deps.orgSkills()).has(name)) refuse(`${name} is managed by your organization and can't be removed here`)
      return refuse(`${name} wasn't installed with \`${cli} skill add\` in this scope; ${cli} only removes skills it installed, since a folder you made may be your own work`)
    }
    const target = await targetFor(scope, name)
    await approve(deps, `Remove skill ${name}?`, { yes: options.yes, force: false })
    await scopeFor(deps, options)
    await targetFor(scope, name)
    await rm(target, { recursive: true, force: true })
    await KeteSkillLock.remove(scope, name)
    deps.out(`Removed ${show(name)}.\n`)
  })
}

export async function update(deps: Deps, name: string | undefined, options: Options) {
  let lock: KeteSkillLock.Lock | undefined
  let scope = ""
  const read = await guard(deps, async () => {
    scope = await scopeFor(deps, options)
    lock = await readLock(scope)
    if (name !== undefined && !lock.skills[name]) {
      if ((await deps.orgSkills()).has(name)) refuse(`${name} is managed by your organization and can't be updated here`)
      refuse(`${show(name)} wasn't installed with \`${cli} skill add\` in this scope`)
    }
    if (Object.keys(lock.skills).length === 0) deps.out(`No skills installed with ${cli}.\n`)
  })
  if (read !== EXIT.ok || lock === undefined) return read
  let code: number = EXIT.ok
  for (const [skill, entry] of Object.entries(lock.skills)) {
    if (name !== undefined && skill !== name) continue
    code = Math.max(code, await guard(deps, () => updateOne(deps, scope, skill, entry, options)))
  }
  return code
}

async function updateOne(deps: Deps, scope: string, name: string, entry: KeteSkillLock.Entry, options: Options) {
  if (!KeteSkillSource.validName(name)) refuse(`the lockfile names ${show(JSON.stringify(name))}, which isn't a skill name; not touching it`)
  const source = sourceOf(entry)
  if (pinned(entry)) return void deps.out(`${show(name)} is pinned to ${show(entry.ref ?? "")}; nothing to update.\n`)
  // A project lockfile comes with the repository: copying a folder from elsewhere on this machine into the
  // project is the person's call every time, --yes or not.
  const outside = !options.global && source.kind === "local" && !inside(await realpath(deps.cwd), source.path)
  const force = (await policyGate(deps, source, "skill.install", "skills")) || outside
  const target = await targetFor(scope, name)
  // Files edited (or deleted) since install; a lockfile path that isn't a safe one inside the skill is refused.
  const edited: string[] = []
  for (const [rel, hash] of Object.entries(entry.files)) {
    if (rel !== "SKILL.md" && KeteSyncSkills.safeRelative(rel) === undefined) refuse(`the lockfile lists ${show(rel)}, which isn't a path inside the skill`)
    const file = path.join(target, ...rel.split("/"))
    const info = await lstat(file).catch(() => undefined)
    const data = info?.isFile() && info.size <= MAX_BYTES ? await readFile(file).catch(() => undefined) : undefined
    if (data === undefined || sha256(data) !== hash) edited.push(rel)
  }
  await withWorkspace(deps, async (workspace) => {
    const upToDate = () => deps.out(`${show(name)} is up to date${edited.length ? `, but ${edited.length} of its files were edited locally` : ""}.\n`)
    if (source.kind === "git" && (await remoteCommit(deps, workspace, source, entry.ref)) === entry.commit) return upToDate()
    const release = source.kind === "marketplace" ? await resolveRelease(deps, source, undefined) : undefined
    if (release && release.version === entry.version) {
      upToDate()
      for (const note of deprecation(release.skill)) deps.out(`  ${show(note)}\n`)
      return
    }
    const next = release ? await download(release, name) : await prepare(deps, workspace, source, { path: entry.path, ref: entry.ref, name })
    const changes = KeteSkillLock.diff(entry.files, next.hashes)
    if (changes.added.length + changes.removed.length + changes.changed.length === 0) {
      // Record a new version whose files are the same, or every update would download it again.
      if (next.version !== undefined) await KeteSkillLock.upsert(scope, name, { ...entry, version: next.version })
      return upToDate()
    }
    const move = next.commit ? ` ${show(entry.commit?.slice(0, 12) ?? "?")} -> ${next.commit.slice(0, 12)}` : next.version ? ` ${show(entry.version ?? "?")} -> ${next.version}` : ""
    deps.out(`Update ${show(name)}${move}\n`)
    deps.out(`  from ${show(KeteSkillSource.display(source))}\n  into ${show(target)}\n`)
    if (edited.length > 0) {
      deps.out(`  Edited since install (an update overwrites them):\n`)
      for (const rel of edited) deps.out(`    ${show(rel)}\n`)
    }
    deps.out(`  added:\n`)
    describeFiles(deps, next.items, changes.added)
    deps.out(`  changed:\n`)
    describeFiles(deps, next.items, changes.changed)
    deps.out(`  removed:\n`)
    for (const rel of changes.removed) deps.out(`    ${show(rel)}\n`)
    describeNotes(deps, next)
    await approve(deps, `Update skill ${name}?`, { yes: options.yes, force: force || edited.length > 0 })
    await scopeFor(deps, options)
    await targetFor(scope, name)
    await install(scope, name, next.items)
    await KeteSkillLock.upsert(scope, name, {
      ...entry,
      ...(next.commit !== undefined ? { commit: next.commit } : {}),
      ...(next.version !== undefined ? { version: next.version } : {}),
      files: next.hashes,
      installedAt: (deps.now?.() ?? new Date()).toISOString(),
    }).catch((error: unknown) => {
      throw new Error(`${name}'s files were updated but the lockfile couldn't be written (${error instanceof Error ? error.message : String(error)}); run \`${cli} skill update ${name}\` again`)
    })
    deps.out(`Updated ${show(name)}.\n`)
  })
}
