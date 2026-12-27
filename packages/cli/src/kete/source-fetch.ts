// Fetching third-party folders (skills, bundles) without running anything in them, and the questions asked
// before they are written: shared by ./skill-flow.ts and ./bundle-flow.ts. Rules: git runs without hooks,
// submodules, LFS filters, redirects or credential prompts, over https and ssh only; only regular files are
// read (no symlinks, hard links or special files), each once, so what is reviewed is what is written.
//
// The CLI can't import @opencode/core, so `match` mirrors core/src/util/wildcard.ts: keep them in step.

export * as KeteSourceFetch from "./source-fetch"

import { createHash } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rm } from "node:fs/promises"
import path from "node:path"
import { Brand } from "@opencode/util/kete/brand"
import { KeteFolderTrustRules } from "@opencode/util/kete/folder-trust"
import { KeteSkillSource } from "@opencode/util/kete/skill-source"
import type { SyncedPolicy } from "@opencode/util/kete/sync/contract"
import { KeteSyncPolicy } from "@opencode/util/kete/sync/policy"
import { JobGit } from "./job-git"

export const EXIT = { ok: 0, failed: 1, refused: 2 } as const

/** Organization policies: undefined when nobody is signed in (none apply), "no-cache" when signed in but never synced. */
export type PolicyInput = readonly SyncedPolicy[] | "no-cache" | undefined

export interface FetchDeps {
  /** Where temporary clones go. */
  readonly tmp: string
  readonly git?: typeof JobGit.run
  /** Extra environment for git (tests). */
  readonly gitEnv?: Record<string, string>
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}

export interface ConfirmDeps {
  readonly interactive: boolean
  readonly confirm: (message: string) => Promise<boolean>
}

export interface PolicyDeps {
  readonly out: (text: string) => void
  /** Throws when the policy can't be read: the flow then refuses. */
  readonly policies: () => Promise<PolicyInput>
}

/** What a folder may hold. */
export interface Rules {
  /** What it is called in messages. */
  readonly what: string
  readonly maxFiles: number
  readonly maxBytes: number
  /** Throws Refused for a relative path that isn't allowed. */
  readonly checkPath: (rel: string) => void
}

export const show = KeteFolderTrustRules.safe
const cli = Brand.cliName
const SCRIPT_EXTENSIONS = new Set([".sh", ".bash", ".zsh", ".fish", ".py", ".js", ".mjs", ".cjs", ".ts", ".rb", ".pl", ".ps1", ".psm1", ".bat", ".cmd", ".exe"])

export class Refused extends Error {
  override readonly name = "Refused"
}
export const refuse = (message: string): never => {
  throw new Refused(message)
}

export const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex")
export const inside = (root: string, file: string) => file.startsWith(root + path.sep)

/** Mirrors core/src/util/wildcard.ts `match`; `ignoreCase` for git sources, whose resource is lower-case (a pattern written `github.com/Acme/*` must still match). */
export function match(input: string, pattern: string, ignoreCase = process.platform === "win32") {
  let escaped = pattern
    .replaceAll("\\", "/")
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  if (escaped.endsWith(" .*")) escaped = escaped.slice(0, -3) + "( .*)?"
  return new RegExp("^" + escaped + "$", ignoreCase ? "si" : "s").test(input.replaceAll("\\", "/"))
}

export const isLink = (file: string) => lstat(file).then((info) => info.isSymbolicLink(), () => false)

export const exists = (file: string) => lstat(file).then(() => true, () => false)


// ---- policy and confirmation ----

/** Whether the person must be asked even with --yes. Throws Refused on a deny or an unreadable policy. */
export async function policyGate(deps: PolicyDeps, source: KeteSkillSource.Source, action: string, noun: string): Promise<boolean> {
  const resource = KeteSkillSource.policyResource(source)
  const policies = await deps.policies().catch((error: unknown) =>
    refuse(`the organization policy can't be read (${error instanceof Error ? error.message : String(error)}); not installing`),
  )
  if (policies === undefined) return false
  if (policies === "no-cache") {
    deps.out(`Your organization's policy hasn't been synced yet, so you'll be asked first. Run \`${cli} sync\` to fetch it.\n`)
    return true
  }
  const ignoreCase = source.kind !== "local" || process.platform === "win32"
  const decision = KeteSyncPolicy.evaluate(policies, { action, resources: [resource], environment: "development" }, (input, pattern) =>
    match(input, pattern, ignoreCase),
  ).enforced
  if (decision?.effect === "deny") refuse(`your organization's policy "${decision.policy.name}" doesn't allow ${noun} from ${resource}`)
  return decision?.effect === "ask"
}

/** Stops with Refused unless the person says yes (--yes counts, unless `force`). */
export async function approve(deps: ConfirmDeps, question: string, options: { yes: boolean; force: boolean }) {
  if (options.yes && !options.force) return
  if (!deps.interactive)
    refuse(`${question} needs your confirmation: run it in a terminal${options.force ? " (your organization's policy requires it, even with --yes)" : ` or pass --yes`}`)
  if (!(await deps.confirm(question))) refuse("cancelled; nothing was changed")
}

// ---- git ----

export interface Workspace {
  readonly root: string
  readonly hooks: string
  readonly clone: string
}

export async function withWorkspace<T>(deps: FetchDeps, work: (workspace: Workspace) => Promise<T>) {
  const root = await mkdtemp(path.join(deps.tmp, "kete-fetch-"))
  try {
    const hooks = path.join(root, "hooks")
    await mkdir(hooks)
    return await work({ root, hooks, clone: path.join(root, "clone") })
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}

const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_LFS_SKIP_SMUDGE: "1" }

/** One git call with hooks, submodule recursion and LFS filters off and no credential prompts. Never throws on a non-zero exit. */
function git(deps: FetchDeps, workspace: Workspace, cwd: string, args: string[]) {
  // Only https and ssh (no ext::, file:// or remote helpers), and no redirects: git fetches the URL the policy checked.
  const config = [
    ...["-c", `core.hooksPath=${workspace.hooks}`, "-c", "submodule.recurse=false"],
    ...["-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false"],
    ...["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", "protocol.ssh.allow=always", "-c", "http.followRedirects=false"],
  ]
  return (deps.git ?? JobGit.run)(cwd, [...config, ...args], {
    timeoutMs: deps.timeoutMs ?? 120_000,
    signal: deps.signal,
    childEnv: { ...GIT_ENV, ...deps.gitEnv },
  })
}

function succeeded(result: JobGit.Result, what: string, source: KeteSkillSource.Source) {
  if (result.exitCode === 0) return result.stdout
  const scrub = (text: string) => (source.kind === "git" ? text.replaceAll(source.url, KeteSkillSource.display(source)) : text)
  if (result.timedOut) throw new Error(`git ${what} timed out`)
  throw new Error(`git ${what} failed: ${scrub(result.stderr.trim() || `exit code ${result.exitCode}`)}`)
}

/** Fetches `ref` (default HEAD) of a git source into the workspace's clone folder and returns the commit. */
export async function fetchGit(deps: FetchDeps, workspace: Workspace, source: KeteSkillSource.Source & { kind: "git" }, ref: string | undefined) {
  const run = (cwd: string, args: string[], what: string) => git(deps, workspace, cwd, args).then((result) => succeeded(result, what, source))
  await run(workspace.root, ["init", "-q", workspace.clone], "init")
  const first = await git(deps, workspace, workspace.clone, ["fetch", "--depth", "1", "--no-tags", "-q", "--", source.url, ref ?? "HEAD"])
  if (first.exitCode === 0) {
    await run(workspace.clone, ["checkout", "--detach", "-q", "FETCH_HEAD"], "checkout")
  } else if (!first.timedOut && KeteSkillSource.pinned(ref)) {
    // A server may refuse to serve an unadvertised commit at depth 1: fetch it all, then check it out.
    await run(workspace.clone, ["fetch", "--no-tags", "-q", "--", source.url], "fetch")
    await run(workspace.clone, ["checkout", "--detach", "-q", ref!], "checkout")
  } else {
    succeeded(first, "fetch", source)
  }
  return (await run(workspace.clone, ["rev-parse", "HEAD"], "rev-parse")).trim()
}

/** The commit a ref points at on the remote, without cloning; undefined if it can't be told. */
export async function remoteCommit(deps: FetchDeps, workspace: Workspace, source: KeteSkillSource.Source & { kind: "git" }, ref: string | undefined) {
  const result = await git(deps, workspace, workspace.root, ["ls-remote", "--", source.url, ref ?? "HEAD"])
  if (result.exitCode !== 0) return undefined
  // An annotated tag lists the tag object first and the commit it points at as `<ref>^{}`.
  const lines = result.stdout.split("\n")
  const line = lines.find((entry) => entry.endsWith("^{}")) ?? lines[0]
  return /^([0-9a-f]{40,64})\s/.exec(line ?? "")?.[1]
}

// ---- reading a folder ----

export interface Item {
  readonly rel: string
  readonly data: Buffer
  readonly script: boolean
}

export const isScript = (rel: string, data: Buffer, executable: boolean) =>
  (data[0] === 0x23 && data[1] === 0x21) || executable || SCRIPT_EXTENSIONS.has(path.extname(rel).toLowerCase())

export const hashesOf = (items: readonly Item[]) => Object.fromEntries(items.map((item) => [item.rel, sha256(item.data)]))

/** Every file of the folder (read once, so what is reviewed is what is written), or Refused. */
export async function collect(folder: string, rules: Rules): Promise<Item[]> {
  const { what, maxFiles, maxBytes } = rules
  const items: Item[] = []
  let total = 0
  const root = await realpath(folder)
  const visit = async (directory: string, prefix: string): Promise<void> => {
    // A folder swapped for a symlink after its lstat must not pull in files from elsewhere.
    const real = await realpath(directory)
    if (real !== root && !inside(root, real)) refuse(`${show(prefix)} moved outside the ${what} while it was read`)
    for (const entry of (await readdir(directory)).toSorted()) {
      if (entry === ".git") continue
      const rel = prefix === "" ? entry : `${prefix}/${entry}`
      if (entry.includes("\\") || entry.includes("\0")) refuse(`${show(rel)} has a name that isn't allowed in a ${what}`)
      const absolute = path.join(directory, entry)
      const info = await lstat(absolute)
      if (info.isDirectory()) {
        await visit(absolute, rel)
        continue
      }
      if (!info.isFile()) refuse(`${show(rel)} is a symlink or special file; a ${what} may only contain regular files`)
      rules.checkPath(rel)
      if (items.length >= maxFiles) refuse(`the ${what} has more than ${maxFiles} files`)
      // Open without following a symlink (or blocking on a FIFO) and check what was opened, so a file swapped
      // after lstat can't smuggle in another one; a hard link could be any file of the person's, so it is
      // refused too. shortcut: Windows has no O_NOFOLLOW, so only the lstat guards it there.
      const handle = await open(absolute, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(() =>
        refuse(`${show(rel)} changed while it was read; try again`),
      )
      const data = await (async () => {
        try {
          const opened = await handle.stat()
          if (!opened.isFile()) refuse(`${show(rel)} is a symlink or special file; a ${what} may only contain regular files`)
          if (opened.nlink > 1) refuse(`${show(rel)} is a hard link; a ${what} may only contain plain files`)
          if (total + opened.size > maxBytes) refuse(`the ${what} is larger than ${maxBytes / 1024 / 1024} MiB`)
          return await handle.readFile()
        } finally {
          await handle.close()
        }
      })()
      total += data.length
      if (total > maxBytes) refuse(`the ${what} is larger than ${maxBytes / 1024 / 1024} MiB`)
      const script = isScript(rel, data, process.platform !== "win32" && (info.mode & 0o111) !== 0)
      items.push({ rel, data, script })
    }
  }
  await visit(root, "")
  return items
}

