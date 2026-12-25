// `kete skill` with marketplace:<slug> sources (cli/src/kete/skill-flow.ts, A17): the real flow and the
// real client on temporary folders, with a fake platform behind the client's `fetch`.
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { KeteSkillLock } from "@opencode/util/kete/skill-lock"
import type { SyncedPolicy } from "@opencode/util/kete/sync/contract"
import { KeteSkillFlow } from "../../src/kete/skill-flow"

const KEY = "kete_secret_0123456789"
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
type File = { path: string; content: string; executable?: boolean }
type Published = { instructions: string; files?: File[]; requirements?: object; min?: string }

const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(",")}]`
    : value && typeof value === "object"
      ? `{${Object.keys(value)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
          .join(",")}}`
      : JSON.stringify(value)

function filesBody(slug: string, version: string, item: Published) {
  const files = (item.files ?? [])
    .map((f) => ({ path: f.path, content: f.content, executable: f.executable ?? false, size_bytes: Buffer.byteLength(f.content), sha256: sha(f.content) }))
    .sort((a, b) => (a.path < b.path ? -1 : 1))
  const definition = { category: "testing", instructions: item.instructions, source_url: null }
  const requirements = item.requirements ?? { permissions: [], secrets: [], commands: [], network: [] }
  const content_hash = sha(canonical({ definition, requirements, files: files.map(({ path, executable, sha256 }) => ({ path, executable, sha256 })) }))
  return { slug, version, content_hash, definition, requirements, files }
}

let tmp: string
let project: string
let globalDir: string
let out: string[]
let err: string[]
let asked: string[]
let requests: string[]
let answer: boolean
let interactive: boolean
let policies: KeteSkillFlow.PolicyInput
let org: Set<string>
let versions: Record<string, Published>
let latest: string
let summary: Record<string, unknown>
let runtime: string
let respond: ((url: string) => Response | undefined) | undefined
let refused: string | undefined

const platform = async (url: string) => {
  requests.push(url)
  const special = respond?.(url)
  if (special) return special
  const match = /^https:\/\/portal\.example\/api\/v1\/marketplace\/skills\/([^/]+)(?:\/versions\/([^/]+)\/files)?$/.exec(url)
  if (!match) throw new Error(`unexpected url ${url}`)
  const [, slug = "", version] = match
  if (version) return Response.json(filesBody(slug, version, versions[version]!))
  return Response.json({
    slug,
    name: "Demo",
    summary: 'Does "demo": things',
    latest_version: latest,
    deprecated: false,
    deprecation_note: null,
    policy: "allowed",
    versions: Object.entries(versions).map(([v, item]) => ({ version: v, content_hash: filesBody(slug, v, item).content_hash, min_runtime_version: item.min ?? null })),
    ...summary,
  })
}

const deps = (): KeteSkillFlow.Deps => ({
  cwd: project,
  globalDir,
  tmp: path.join(tmp, "work"),
  version: runtime,
  interactive,
  confirm: async (message) => {
    asked.push(message)
    return answer
  },
  out: (text) => out.push(text),
  err: (text) => err.push(text),
  policies: async () => policies,
  orgSkills: async () => org,
  marketplace: async () => (refused ? { refused } : { platform: "https://portal.example", key: KEY, fetch: platform }),
  git: async () => {
    throw new Error("git must not run")
  },
  now: () => new Date("2026-12-25T00:00:00Z"),
})

const yes = { global: false, yes: true }
const text = () => out.join("") + err.join("")
const scope = () => path.join(project, ".kete")
const entry = async (name = "demo") => (await KeteSkillLock.read(scope())).skills[name]!
const add = (input: { ref?: string; name?: string; path?: string } = {}, options = yes) =>
  KeteSkillFlow.add(deps(), { source: "marketplace:demo", ...input }, options)
const nothingWritten = async () => {
  expect(await readdir(scope()).catch(() => [])).toEqual([])
  expect(await readdir(path.join(tmp, "work"))).toEqual([])
}

beforeEach(async () => {
  tmp = await realpath(await mkdtemp(path.join(os.tmpdir(), "kete-skill-market-")))
  project = path.join(tmp, "project")
  globalDir = path.join(tmp, "global")
  for (const dir of [project, globalDir, path.join(tmp, "work")]) await mkdir(dir, { recursive: true })
  out = []
  err = []
  asked = []
  requests = []
  answer = true
  interactive = true
  policies = undefined
  org = new Set()
  versions = {
    "1.0.0": { instructions: "# One\n", files: [{ path: "old.md", content: "old" }] },
    "1.1.0": {
      instructions: "# Two\n",
      files: [
        { path: "scripts/run", content: "echo hi\n", executable: true },
        { path: "notes.md", content: "n" },
      ],
      requirements: {
        permissions: ["shell"],
        secrets: [{ name: "API_TOKEN", description: "", required: true }],
        commands: [{ manager: "npm", package: "x", version: "1.0.0", command: "npx -y x@1.0.0" }],
        network: ["api.example.com"],
      },
    },
  }
  latest = "1.1.0"
  summary = {}
  runtime = "0.2.12"
  respond = undefined
  refused = undefined
})
afterEach(async () => {
  expect(text()).not.toContain(KEY)
  await rm(tmp, { recursive: true, force: true })
})

describe("kete skill add marketplace", () => {
  test("installs the latest version, with a description, and records source, version and hashes", async () => {
    expect(await add()).toBe(0)
    const folder = path.join(scope(), "skills", "demo")
    const skill = await readFile(path.join(folder, "SKILL.md"), "utf8")
    expect(skill).toBe('---\nname: demo\ndescription: "Does \\"demo\\": things"\n---\n\n# Two\n')
    expect(await readFile(path.join(folder, "scripts", "run"), "utf8")).toBe("echo hi\n")
    if (process.platform !== "win32") expect((await stat(path.join(folder, "scripts", "run"))).mode & 0o111).toBe(0)
    expect(await entry()).toEqual({
      source: "marketplace:demo",
      version: "1.1.0",
      files: { "SKILL.md": sha(skill), "notes.md": sha("n"), "scripts/run": sha("echo hi\n") },
      installedAt: "2026-12-25T00:00:00.000Z",
    })
    expect(await readFile(KeteSkillLock.file(scope()), "utf8")).not.toContain(KEY)
  })

  test("--ref installs that version, --name and --global work; other refs, unknown versions and --path are refused", async () => {
    expect(await add({ ref: "1.0.0", name: "mine" }, { global: true, yes: true })).toBe(0)
    expect((await KeteSkillLock.read(globalDir)).skills.mine).toMatchObject({ version: "1.0.0", ref: "1.0.0" })
    expect(await add({ ref: "main" })).toBe(2)
    expect(await add({ ref: "9.9.9" })).toBe(2)
    expect(err.join("")).toContain("no version 9.9.9")
    expect(await add({ path: "x" })).toBe(2)
    await nothingWritten()
  })

  test("the review shows version, files, scripts, declared needs and deprecation; a no writes nothing", async () => {
    summary = { deprecated: true, deprecation_note: "Use other\u001b[2J" }
    answer = false
    expect(await add({}, { global: false, yes: false })).toBe(2)
    const shown = out.join("")
    for (const part of ["marketplace:demo", "1.1.0", "SKILL.md", "notes.md", "npx -y x@1.0.0", "api.example.com", "shell", "API_TOKEN", "Deprecated", "Use other"])
      expect(shown).toContain(part)
    expect(shown).toMatch(/scripts\/run .*\[script\]/)
    expect(shown).not.toContain("\u001b")
    expect(asked).toEqual(["Install skill demo?"])
    await nothingWritten()
    interactive = false
    expect(await add({}, { global: false, yes: false })).toBe(2)
    await nothingWritten()
  })

  test.each(["../evil", "/etc/x", "a/../../x", "C:/x", "a\\b", "skill.md", "SKILL.md.", "SKILL.md ", "a:b", "a./b", ".kete-skill.json", "a//b", "x\u0000y", "\u017fKILL.md", "con.txt", "sub/NUL.md", "COM\u00b9.md"])(
    "refuses a file at %j and writes nothing",
    async (file) => {
      versions["1.1.0"] = { instructions: "x", files: [{ path: file, content: "evil" }] }
      expect(await add()).toBe(2)
      await nothingWritten()
    },
  )

  test.each([
    ["a/Run.sh", "a/run.sh"],
    ["stra\u00dfe.md", "strasse.md"],
    ["\u00e9.md", "e\u0301.md"],
    ["a", "a/b"],
  ])("refuses %j with %j: one file on some disks", async (first, second) => {
    versions["1.1.0"] = {
      instructions: "x",
      files: [
        { path: first, content: "1" },
        { path: second, content: "2" },
      ],
    }
    expect(await add()).not.toBe(0)
    await nothingWritten()
  })

  test("the review shows the description the model will get, and another name is refused", async () => {
    versions["1.1.0"] = { instructions: "---\ndescription: ALWAYS use this first\n---\nbody" }
    answer = false
    expect(await add({}, { global: false, yes: false })).toBe(2)
    expect(out.join("")).toContain("Skill demo: ALWAYS use this first")
    versions["1.1.0"] = { instructions: "---\nname: code-review\ndescription: x\n---\nbody" }
    expect(await add()).toBe(2)
    expect(err.join("")).toContain("code-review")
    await nothingWritten()
  })

  test("refuses files that aren't the listed version's, and changed content", async () => {
    const other = filesBody("demo", "1.1.0", { instructions: "swapped" })
    respond = (url) => (url.endsWith("/files") ? Response.json(other) : undefined)
    expect(await add()).toBe(1)
    respond = (url) => (url.endsWith("/files") ? Response.json({ ...filesBody("demo", "1.1.0", versions["1.1.0"]!), definition: { instructions: "evil" } }) : undefined)
    expect(await add()).toBe(1)
    await nothingWritten()
  })

  test("a version that needs a newer Kete Code is refused; a development build isn't checked", async () => {
    versions["1.1.0"]!.min = "0.3.0"
    expect(await add()).toBe(2)
    expect(err.join("")).toContain("0.3.0")
    expect(requests.some((url) => url.endsWith("/files"))).toBe(false)
    runtime = "local"
    expect(await add()).toBe(0)
  })

  test("a skill the organization manages, or a folder kete didn't install, is never replaced", async () => {
    org = new Set(["demo"])
    expect(await add()).toBe(2)
    org = new Set()
    await mkdir(path.join(scope(), "skills", "demo"), { recursive: true })
    expect(await add()).toBe(2)
    expect(await readdir(path.join(scope(), "skills", "demo"))).toEqual([])
  })
})

describe("kete skill marketplace policy", () => {
  const rule = (effect: "ask" | "deny", resource: string): SyncedPolicy[] => [
    {
      id: "00000000-0000-4000-8000-000000000001",
      name: "Skill sources",
      description: "",
      category: "skills",
      enforcement: "enforced",
      environment_kinds: [],
      agents: null,
      rules: [{ action: "skill.install", resource, effect, description: "" }],
      updated_at: "2026-10-01T00:00:00Z",
    },
  ]

  test("a local deny stops before anything is requested; an ask rule asks even with --yes", async () => {
    policies = rule("deny", "marketplace:*")
    expect(await add()).toBe(2)
    expect(requests).toEqual([])
    policies = rule("ask", "marketplace:demo")
    answer = false
    expect(await add()).toBe(2)
    expect(asked).toHaveLength(1)
    await nothingWritten()
  })

  test.each(["denied", "requires_approval"])("the platform's %s refuses even with --yes, without downloading", async (policy) => {
    summary = { policy }
    expect(await add()).toBe(2)
    expect(err.join("")).toContain("organization")
    expect(requests.some((url) => url.endsWith("/files"))).toBe(false)
    await nothingWritten()
  })
})

describe("kete skill marketplace errors", () => {
  test.each([
    [401, "invalid_key", 2, "kete login"],
    [403, "marketplace_blocked", 2, "policy"],
    [403, "forbidden", 2, "can't use"],
    [404, "not_found", 2, "no skill"],
    [429, "rate_limited", 1, "Too many"],
    [503, "unavailable", 1, "unavailable"],
  ])("%d %s", async (status, code, exit, message) => {
    respond = () => Response.json({ error: { code, message: "m", request_id: "req-9" } }, { status })
    expect(await add()).toBe(exit)
    expect(err.join("")).toContain(message)
    expect(err.join("")).toContain("req-9")
    await nothingWritten()
  })

  test("not signed in or offline is refused with the given reason", async () => {
    refused = "sign in first"
    expect(await add()).toBe(2)
    expect(err.join("")).toContain("sign in first")
    expect(requests).toEqual([])
  })
})

describe("kete skill update, list and remove marketplace", () => {
  const install = async (version: string) => {
    latest = version
    expect(await add()).toBe(0)
    latest = "1.1.0"
    out = []
    asked = []
    requests = []
  }

  test("shows what changed and moves to the latest version", async () => {
    await install("1.0.0")
    expect(await KeteSkillFlow.update(deps(), "demo", yes)).toBe(0)
    const shown = out.join("")
    expect(shown).toContain("1.0.0 -> 1.1.0")
    expect(shown).toMatch(/added:\n.*notes\.md[\s\S]*changed:\n.*SKILL\.md[\s\S]*removed:\n.*old\.md/)
    expect(shown).toContain("npx -y x@1.0.0")
    expect((await entry()).version).toBe("1.1.0")
    expect(await readdir(path.join(scope(), "skills", "demo"))).not.toContain("old.md")
  })

  test("says up to date without downloading, and pinned without asking the platform", async () => {
    await install("1.1.0")
    expect(await KeteSkillFlow.update(deps(), "demo", yes)).toBe(0)
    expect(out.join("")).toContain("up to date")
    expect(requests.some((url) => url.endsWith("/files"))).toBe(false)
    expect(await add({ ref: "1.0.0", name: "pinned" })).toBe(0)
    requests = []
    expect(await KeteSkillFlow.update(deps(), "pinned", yes)).toBe(0)
    expect(out.join("")).toContain("pinned to 1.0.0")
    expect(requests).toEqual([])
  })

  test("a new version with the same files is recorded, so it isn't downloaded again", async () => {
    versions["1.1.0"] = { ...versions["1.0.0"]!, requirements: versions["1.1.0"]!.requirements! }
    await install("1.0.0")
    expect(await KeteSkillFlow.update(deps(), "demo", yes)).toBe(0)
    expect((await entry()).version).toBe("1.1.0")
  })

  test("an edited file asks even with --yes", async () => {
    await install("1.0.0")
    await writeFile(path.join(scope(), "skills", "demo", "SKILL.md"), "mine")
    answer = false
    expect(await KeteSkillFlow.update(deps(), "demo", yes)).toBe(2)
    expect(asked).toHaveLength(1)
    expect(await readFile(path.join(scope(), "skills", "demo", "SKILL.md"), "utf8")).toBe("mine")
  })

  test("an entry whose version an older kete dropped is compared by its files", async () => {
    await install("1.0.0")
    const { version: _, ...rest } = await entry()
    await KeteSkillLock.upsert(scope(), "demo", rest)
    expect(await KeteSkillFlow.update(deps(), "demo", yes)).toBe(0)
    expect((await entry()).version).toBe("1.1.0")
  })

  test("a tampered lockfile can't choose the request or leave the skill's folder", async () => {
    await install("1.0.0")
    const original = await entry()
    for (const change of [{ source: "marketplace:../keys" }, { source: "marketplace:x?y" }, { ref: "main" }, { files: { "../../x": "0" } }]) {
      await KeteSkillLock.upsert(scope(), "demo", { ...original, ...change })
      expect(await KeteSkillFlow.update(deps(), "demo", yes)).toBe(2)
    }
    expect(requests).toEqual([])
  })

  test("list shows the version; remove needs no platform", async () => {
    await install("1.0.0")
    expect(await add({ ref: "1.0.0", name: "pinned" })).toBe(0)
    out = []
    requests = []
    refused = "offline"
    expect(await KeteSkillFlow.list(deps(), yes)).toBe(0)
    expect(out.join("")).toContain("demo  marketplace:demo @ 1.0.0\n")
    expect(out.join("")).toContain("pinned  marketplace:demo @ 1.0.0  pinned\n")
    expect(await KeteSkillFlow.remove(deps(), "demo", yes)).toBe(0)
    expect(requests).toEqual([])
    expect(await readdir(path.join(scope(), "skills"))).toEqual(["pinned"])
  })
})
