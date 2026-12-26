// Marketplace skills (docs/platform/marketplace-v1.md): GET /api/v1/marketplace/skills/{slug} and its
// versions' files, with the account's key. `files` returns only a response whose slug, version, sizes,
// SHA-256s and content hash all check out: that catches a damaged or mixed-up response, not a
// compromised platform. File paths are NOT checked here; whoever writes them must
// (cli/src/kete/skill-flow.ts). Errors are typed, keep the request id and never carry the key.

import { createHash } from "node:crypto"
import { Schema } from "effect"
import { printable } from "./share.js"
import { KeteSkillSource } from "./skill-source.js"
import { ErrorResponse } from "./sync/contract.js"

export type Options = {
  readonly platform: string
  readonly key: string
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>
  readonly signal?: AbortSignal
}

/** A version's files are at most 1 MiB plus its instructions; JSON escapes can make that several times larger. */
export const MAX_RESPONSE = 8 * 1024 * 1024
const timeout = 30_000

const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/
export const validVersion = (value: string) => VERSION.test(value)

const text = (max: number) => Schema.String.check(Schema.isMaxLength(max))
const Version = Schema.String.check(Schema.isPattern(VERSION))
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))

export const Skill = Schema.Struct({
  slug: Schema.String,
  name: text(80),
  summary: text(200),
  latest_version: Version,
  deprecated: Schema.Boolean,
  deprecation_note: Schema.NullOr(text(500)),
  policy: Schema.Literals(["allowed", "requires_approval", "denied"]),
  versions: Schema.Array(Schema.Struct({ version: Version, content_hash: Hash, min_runtime_version: Schema.NullOr(Version) })),
})
export type Skill = typeof Skill.Type

/** What the publisher declares the skill needs; shown to the person before installing. */
export const Requirements = Schema.Struct({
  permissions: Schema.Array(text(40)),
  secrets: Schema.Array(Schema.Struct({ name: text(64) })),
  commands: Schema.Array(Schema.Struct({ command: text(300) })),
  network: Schema.Array(text(253)),
})

export const Files = Schema.Struct({
  slug: Schema.String,
  version: Version,
  content_hash: Hash,
  definition: Schema.Struct({ instructions: text(50_000).check(Schema.isMinLength(1)) }),
  requirements: Requirements,
  files: Schema.Array(
    Schema.Struct({ path: text(300), size_bytes: Schema.Number, sha256: Hash, executable: Schema.Boolean, content: text(100_000) }),
  ).check(Schema.isMaxLength(50)),
})
export type Files = typeof Files.Type
// `definition` and `requirements` as sent: the content hash covers fields this version doesn't know.
const Raw = Schema.Struct({ definition: Schema.Unknown, requirements: Schema.Unknown })

export type ErrorCode =
  | "unauthorized"
  | "forbidden"
  | "blocked"
  | "not_found"
  | "rate_limited"
  | "server"
  | "network"
  | "timeout"
  | "invalid_response"

export class MarketplaceError extends Error {
  override readonly name = "MarketplaceError"
  constructor(
    message: string,
    readonly code: ErrorCode,
  ) {
    super(message)
  }
}

export async function skill(options: Options, slug: string): Promise<Skill> {
  const { body, reference } = await get(options, slug, "")
  const decoded = Schema.decodeUnknownOption(Skill)(body)
  if (decoded._tag === "None" || decoded.value.slug !== slug) throw unexpected(reference)
  return decoded.value
}

export async function files(options: Options, slug: string, version: string): Promise<Files> {
  if (!validVersion(version)) throw new MarketplaceError("not a marketplace version", "invalid_response")
  const { body, reference } = await get(options, slug, `/versions/${version}/files`)
  const decoded = Schema.decodeUnknownOption(Files)(body)
  const raw = Schema.decodeUnknownOption(Raw)(body)
  if (decoded._tag === "None" || raw._tag === "None" || decoded.value.slug !== slug || decoded.value.version !== version)
    throw unexpected(reference)
  const value = decoded.value
  const damaged = value.files.some((file) => file.sha256 !== sha256(file.content) || file.size_bytes !== Buffer.byteLength(file.content))
  if (damaged || contentHash({ ...raw.value, files: value.files }) !== value.content_hash)
    throw new MarketplaceError(`The skill's files don't match their published hash${reference}; nothing from it was used`, "invalid_response")
  return value
}

const sha256 = (value: string) => createHash("sha256").update(value, "utf8").digest("hex")

/** The platform's `catalogContentHash`: SHA-256 of canonical JSON (keys sorted by UTF-16 code unit, no whitespace). */
function contentHash(input: { definition: unknown; requirements: unknown; files: Files["files"] }) {
  const byPath = input.files.toSorted((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return sha256(canonical({ ...input, files: byPath.map((file) => ({ path: file.path, executable: file.executable, sha256: file.sha256 })) }))
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (typeof value !== "object" || value === null) return JSON.stringify(value)
  const entries = Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([name, item]) => `${JSON.stringify(name)}:${canonical(item)}`).join(",")}}`
}

/**
 * SKILL.md for a marketplace skill. The marketplace serves only its body, and the runtime offers the
 * model only skills with a `description`, so the slug and summary go on top unless the instructions
 * already describe themselves. A JSON string is a valid YAML double-quoted one.
 */
export function skillMd(from: Pick<Skill, "slug" | "name" | "summary">, instructions: string) {
  if (describes(instructions)) return instructions
  const line = (value: string) => value.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]+/g, " ").replace(/ {2,}/g, " ").trim()
  return `---\nname: ${from.slug}\ndescription: ${JSON.stringify(line(from.summary) || line(from.name))}\n---\n\n${instructions}`
}

function describes(instructions: string) {
  try {
    return Boolean(KeteSkillSource.frontmatter(instructions).description?.trim())
  } catch {
    // Not front matter this runtime would load: it stays in the body, under ours.
    return false
  }
}

const unexpected = (reference: string) => new MarketplaceError(`The platform sent an unexpected marketplace response${reference}`, "invalid_response")

async function get(options: Options, slug: string, rest: string) {
  if (!KeteSkillSource.validSlug(slug)) throw new MarketplaceError("not a marketplace skill name", "invalid_response")
  const request = options.fetch ?? fetch
  const signal = AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(timeout)])
  // The body is read inside the same guard: a slow or broken download is a network failure too.
  const { response, content } = await (async () => {
    const response = await request(`${options.platform}/api/v1/marketplace/skills/${slug}${rest}`, {
      method: "GET",
      headers: { authorization: `Bearer ${options.key}`, accept: "application/json" },
      redirect: "error",
      signal,
    })
    return { response, content: await read(response) }
  })().catch((error: unknown) => {
    if (options.signal?.aborted) throw new MarketplaceError("The marketplace request was cancelled", "network")
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
      throw new MarketplaceError(`The platform at ${options.platform} did not answer within ${timeout / 1000} seconds`, "timeout")
    throw new MarketplaceError(`Could not reach the platform at ${options.platform}`, "network")
  })
  const body = parse(content)
  const failure = response.ok ? undefined : Schema.decodeUnknownOption(ErrorResponse)(body)
  const error = failure?._tag === "Some" ? failure.value.error : undefined
  const id = error?.request_id ?? response.headers.get("x-kete-request-id") ?? undefined
  const reference = id ? ` (request ${printable(id).slice(0, 100)})` : ""
  if (response.ok) return { body, reference }
  const detail = error ? printable(error.message).slice(0, 300) : `HTTP ${response.status}`
  if (response.status === 401)
    throw new MarketplaceError(`The platform no longer accepts this device's key${reference}. Run \`kete login\` again.`, "unauthorized")
  if (response.status === 403 && error?.code === "marketplace_blocked")
    throw new MarketplaceError(`Your organization's policy doesn't allow installing ${slug}${reference}`, "blocked")
  if (response.status === 403) throw new MarketplaceError(`This key can't use the marketplace: ${detail}${reference}`, "forbidden")
  if (response.status === 404)
    throw new MarketplaceError(`The marketplace has no skill or version like that, or it is turned off on this platform${reference}`, "not_found")
  if (response.status === 429) {
    const wait = /^\d{1,5}$/.exec(response.headers.get("retry-after") ?? "")?.[0]
    throw new MarketplaceError(`Too many marketplace requests; try again ${wait ? `in ${wait} seconds` : "later"}${reference}`, "rate_limited")
  }
  if (response.status >= 500) throw new MarketplaceError(`The platform is unavailable (${detail})${reference}`, "server")
  throw new MarketplaceError(`The platform rejected the marketplace request: ${detail}${reference}`, "invalid_response")
}

/** The body as text, or undefined once it passes MAX_RESPONSE (the rest isn't downloaded). */
async function read(response: Response) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    size += chunk.length
    if (size > MAX_RESPONSE) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString("utf8")
}

function parse(content: string | undefined): unknown {
  try {
    return content === undefined ? undefined : JSON.parse(content)
  } catch {
    // Not JSON (a proxy's error page, say): the caller reports it as an unexpected response.
    return undefined
  }
}

export * as KeteMarketplace from "./marketplace.js"
