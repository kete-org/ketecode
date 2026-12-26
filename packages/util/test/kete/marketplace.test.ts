// Marketplace skills v1 client (docs/platform/marketplace-v1.md). HASH comes from the platform's own
// `catalogContentHash` over FILES, so a drift in the algorithm fails here.
import { createHash } from "node:crypto"
import { describe, expect, test } from "bun:test"
import { KeteMarketplace, MarketplaceError } from "../../src/kete/marketplace.js"
import { KeteSkillSource } from "../../src/kete/skill-source.js"

const key = "kete_secret_0123456789"
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const file = (path: string, content: string, executable = false) => ({
  path,
  content,
  executable,
  size_bytes: Buffer.byteLength(content),
  sha256: sha(content),
})
const HASH = "f067ab2659da5343cdd92455a460393f769e5af4c7e43957d024e9a8cf6711b9"
const FILES = {
  slug: "demo",
  version: "1.10.0",
  content_hash: HASH,
  definition: { source_url: null, instructions: '# Démo\n\n"quoted" \u2028 line', category: "testing", zz_future: { b: 1, a: [true, null] } },
  requirements: { permissions: ["shell"], secrets: [], commands: [], network: ["*.example.com"] },
  files: [file("scripts/run.sh", '#!/bin/sh\necho "hé"\n', true), file("notes.md", "a\n")],
}
const SKILL = {
  slug: "demo",
  name: "Demo",
  summary: "A demo",
  category: "testing",
  tags: [],
  latest_version: "1.10.0",
  deprecated: false,
  deprecation_note: null,
  installed: null,
  policy: "allowed",
  description: "",
  icon: "x",
  versions: [{ version: "1.10.0", published_at: "2026-10-10T08:00:00Z", changelog: "", content_hash: HASH, min_runtime_version: null }],
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers })

function setup(respond: () => Response | Promise<Response>) {
  const seen: { url: string; init: RequestInit }[] = []
  return {
    seen,
    options: {
      platform: "https://portal.example",
      key,
      fetch: async (url: string, init: RequestInit) => {
        seen.push({ url, init })
        return respond()
      },
    },
  }
}
const failure = async (run: () => Promise<unknown>) => {
  const error = await run().then(
    () => undefined,
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(MarketplaceError)
  expect(String(error)).not.toContain(key)
  return error as MarketplaceError
}

describe("KeteMarketplace", () => {
  test("skill asks for the slug with the key, without following redirects, and ignores unknown fields", async () => {
    const { seen, options } = setup(() => json(200, { ...SKILL, future: 1 }))
    expect((await KeteMarketplace.skill(options, "demo")).latest_version).toBe("1.10.0")
    expect(seen[0]!.url).toBe("https://portal.example/api/v1/marketplace/skills/demo")
    expect(seen[0]!.init.redirect).toBe("error")
    expect((seen[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${key}`)
  })

  test("files recomputes the platform's content hash, over fields it doesn't know too", async () => {
    const { seen, options } = setup(() => json(200, FILES))
    const result = await KeteMarketplace.files(options, "demo", "1.10.0")
    expect(result.files.map((item) => item.path)).toEqual(["scripts/run.sh", "notes.md"])
    expect(seen[0]!.url).toBe("https://portal.example/api/v1/marketplace/skills/demo/versions/1.10.0/files")
  })

  test.each([
    ["another slug", { slug: "other" }],
    ["another version", { version: "1.9.0" }],
    ["changed instructions", { definition: { ...FILES.definition, instructions: "evil" } }],
    ["changed requirements", { requirements: { ...FILES.requirements, network: [] } }],
    ["changed content", { files: [{ ...FILES.files[0]!, content: "evil" }, FILES.files[1]!] }],
    ["a wrong size", { files: [{ ...FILES.files[0]!, size_bytes: 1 }, FILES.files[1]!] }],
    ["a dropped executable flag", { files: [{ ...FILES.files[0]!, executable: false }, FILES.files[1]!] }],
    ["a missing file", { files: [FILES.files[0]!] }],
    ["too many files", { files: Array.from({ length: 51 }, (_, i) => file(`f${i}`, "")) }],
    ["no instructions", { definition: {} }],
  ])("files refuses %s", async (_name, change) => {
    const error = await failure(() => KeteMarketplace.files(setup(() => json(200, { ...FILES, ...change })).options, "demo", "1.10.0"))
    expect(error.code).toBe("invalid_response")
  })

  test("skill refuses another slug, junk, and a body over the limit", async () => {
    for (const respond of [
      () => json(200, { ...SKILL, slug: "other" }),
      () => new Response("<html>"),
      () => json(200, { ...SKILL, latest_version: "latest" }),
      () => json(200, { ...SKILL, padding: "x".repeat(KeteMarketplace.MAX_RESPONSE) }),
    ])
      expect((await failure(() => KeteMarketplace.skill(setup(respond).options, "demo"))).code).toBe("invalid_response")
  })

  test("a slug or version that isn't one never reaches a URL", async () => {
    const { seen, options } = setup(() => json(200, SKILL))
    await failure(() => KeteMarketplace.skill(options, "../keys"))
    await failure(() => KeteMarketplace.files(options, "demo", "1/../../x"))
    expect(seen).toEqual([])
  })

  test.each([
    [401, "invalid_key", "unauthorized"],
    [403, "forbidden", "forbidden"],
    [403, "marketplace_blocked", "blocked"],
    [404, "not_found", "not_found"],
    [429, "rate_limited", "rate_limited"],
    [500, "internal", "server"],
    [503, "unavailable", "server"],
    [400, "invalid_request", "invalid_response"],
  ])("%d %s is %s, with the request id and no control characters", async (status, code, expected) => {
    const body = { error: { code, message: "no\u001b[31m", request_id: "req-1\u001b" } }
    const error = await failure(() => KeteMarketplace.skill(setup(() => json(status, body, { "retry-after": "17" })).options, "demo"))
    expect(error.code).toBe(expected as MarketplaceError["code"])
    expect(error.message).toContain("req-1")
    expect(error.message).not.toContain("\u001b")
    if (status === 429) expect(error.message).toContain("17 seconds")
  })

  test("network failures and a body that breaks off are reported without the cause's text", async () => {
    const down = await failure(() => KeteMarketplace.skill(setup(() => Promise.reject(new Error(`boom ${key}`))).options, "demo"))
    expect(down.code).toBe("network")
    const broken = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error(key))
          },
        }),
      )
    expect((await failure(() => KeteMarketplace.skill(setup(broken).options, "demo"))).code).toBe("network")
    const slow = await failure(() => KeteMarketplace.skill(setup(() => Promise.reject(new DOMException("t", "TimeoutError"))).options, "demo"))
    expect(slow.code).toBe("timeout")
  })

  test("skillMd adds a name and description the front matter parser reads back", () => {
    const summary = 'Use when: "a11y", it\'s # hard\n--- \u2028 \\ {x} – ok'
    const text = KeteMarketplace.skillMd({ slug: "demo", name: "Demo", summary }, "# Body\n")
    expect(KeteSkillSource.frontmatter(text)).toEqual({ name: "demo", description: 'Use when: "a11y", it\'s # hard --- \\ {x} – ok' })
    expect(text.endsWith("---\n\n# Body\n")).toBe(true)
    expect(KeteSkillSource.frontmatter(KeteMarketplace.skillMd({ slug: "demo", name: "Demo", summary: " " }, "x")).description).toBe("Demo")
  })

  test("skillMd keeps instructions that already describe themselves, and wraps a front matter it can't trust", () => {
    const own = "---\ndescription: Mine\n---\nbody"
    expect(KeteMarketplace.skillMd({ slug: "demo", name: "Demo", summary: "s" }, own)).toBe(own)
    const js = "---js\nmodule.exports = {}\n---\nbody"
    expect(KeteSkillSource.frontmatter(KeteMarketplace.skillMd({ slug: "demo", name: "Demo", summary: "s" }, js)).description).toBe("s")
  })
})
