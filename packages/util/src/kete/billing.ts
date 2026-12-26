// Plan, balance and entitlements (docs/platform/billing-v1.md): GET /api/v1/billing with the account's
// key, cached in <config>/managed/<organization id>/billing.json next to the synced agents, so
// `kete logout` removes it with them. Shared by the CLI and the runtime (core/src/kete/billing.ts).
//
// A 404 means the platform has pricing off: it is cached as `billing: null` and everything about
// billing stays hidden. Nothing here blocks work: an absent, stale or failed copy is just unknown.
// Money is integer micro-units; 10,000 micros are one credit.

export * as KeteBilling from "./billing.js"

import { readFile } from "node:fs/promises"
import path from "node:path"
import { Schema } from "effect"
import { KeteAccount } from "./account.js"
import { KeteOffline } from "./offline.js"
import { printable } from "./share.js"
import { KeteSyncCache } from "./sync/cache.js"
import { ErrorResponse } from "./sync/contract.js"

export const MICROS_PER_CREDIT = 10_000
/** How long the runtime uses a cached copy before asking again. */
export const MAX_AGE = 60 * 60 * 1000
const TIMEOUT = 15_000
const PASS_NOTICE = 3 * 24 * 60 * 60 * 1000

// Statuses and bucket types are plain strings: v1 may gain values an older runtime doesn't know.
export const Billing = Schema.Struct({
  organization: Schema.Struct({ id: Schema.String, name: Schema.String }),
  plan: Schema.Struct({
    slug: Schema.String,
    name: Schema.String,
    status: Schema.String,
    period_end: Schema.NullOr(Schema.String),
    cancel_at_period_end: Schema.Boolean,
    renews: Schema.Boolean,
  }),
  balance_micros: Schema.Int,
  allowance_micros: Schema.Int,
  allowance_remaining_micros: Schema.Int,
  buckets: Schema.NullOr(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        granted_micros: Schema.Int,
        remaining_micros: Schema.Int,
        expires_at: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  cloud_hours: Schema.NullOr(Schema.Struct({ included_seconds: Schema.Int, used_seconds: Schema.Int })),
  /** Partial: an absent key means "not limited here". */
  entitlements: Schema.Record(Schema.String, Schema.Unknown),
  billing_url: Schema.String,
})
export type Billing = typeof Billing.Type

export const Cached = Schema.Struct({
  version: Schema.Literal(1),
  /** When this copy was fetched (ISO 8601). */
  fetched_at: Schema.String,
  /** `null`: the platform has pricing off (404). */
  billing: Schema.NullOr(Billing),
})
export type Cached = typeof Cached.Type

export type Options = KeteAccount.Options & {
  readonly fetch?: (input: string, init: RequestInit) => Promise<Response>
  /** Use a cached copy younger than this many milliseconds instead of asking the platform. */
  readonly maxAge?: number
  readonly now?: number
}

export type Outcome =
  | { readonly kind: "signed-out" }
  | {
      readonly kind: "ok"
      readonly platform: string
      /** The account's organization id. */
      readonly organization: string
      readonly cached: Cached
      /** Why this answer couldn't be saved; it is still good. */
      readonly unsaved?: string
    }
  | {
      readonly kind: "failed"
      readonly platform: string
      readonly organization: string
      readonly error: BillingError
      readonly cached: Cached | undefined
    }

/** The message is fixed text plus sanitized platform text; it never holds the key. */
export class BillingError extends Error {
  override readonly name = "BillingError"
}

export const decode = (value: unknown) => {
  const decoded = Schema.decodeUnknownOption(Billing)(value)
  return decoded._tag === "Some" ? decoded.value : undefined
}

export function file(config: string, organization: string) {
  return path.join(KeteSyncCache.directory(config, organization), "billing.json")
}

/** The cached copy, or undefined: a missing or unreadable cache is only a reason to fetch again. */
async function read(config: string, organization: string) {
  const text = await readFile(file(config, organization), "utf8").catch(() => undefined)
  if (text === undefined) return undefined
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(Cached))(text)
  return decoded._tag === "Some" ? decoded.value : undefined
}

/** The signed-in account's cached copy (no network). */
export async function load(options: Pick<Options, "config">) {
  const account = await KeteAccount.read(options)
  if (!account) return undefined
  const cached = await read(options.config, account.organization.id)
  return cached && { platform: account.platform_url, organization: account.organization.id, cached }
}

/** Asks the platform, or answers from a cached copy younger than `maxAge`. Never rejects on a platform error. */
export async function refresh(options: Options): Promise<Outcome> {
  const now = options.now ?? Date.now()
  const account = await KeteAccount.read(options)
  if (!account) return { kind: "signed-out" }
  const platform = account.platform_url
  const organization = account.organization.id
  const previous = await read(options.config, organization)
  const age = previous ? now - Date.parse(previous.fetched_at) : Number.NaN
  if (previous && options.maxAge !== undefined && age >= 0 && age < options.maxAge)
    return { kind: "ok", platform, organization, cached: previous }
  const key = await KeteAccount.key(options, account).catch(() => undefined)
  if (key === undefined)
    return { kind: "failed", platform, organization, error: new BillingError("This device's key is missing. Run `kete login` again."), cached: previous }
  const answer = await request(platform, key, options.fetch ?? fetch).catch((error: unknown) =>
    error instanceof BillingError ? error : new BillingError("The billing request failed"),
  )
  // Signed out or into another account meanwhile: this answer is nobody's any more.
  if ((await KeteAccount.read(options))?.key_id !== account.key_id) return { kind: "signed-out" }
  if (answer instanceof BillingError) return { kind: "failed", platform, organization, error: answer, cached: previous }
  const cached = Cached.make({ version: 1, fetched_at: new Date(now).toISOString(), billing: answer })
  const unsaved = await KeteSyncCache.writeAtomic(file(options.config, organization), cached).then(
    () => undefined,
    (error: unknown) => (error instanceof Error ? error.message : String(error)),
  )
  return { kind: "ok", platform, organization, cached, ...(unsaved === undefined ? {} : { unsaved }) }
}

async function request(platform: string, key: string, send: NonNullable<Options["fetch"]>): Promise<Billing | null> {
  const response = await send(`${platform}/api/v1/billing`, {
    method: "GET",
    headers: { authorization: `Bearer ${key}`, accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch((error: unknown) => {
    throw new BillingError(
      error instanceof Error && error.name === "TimeoutError"
        ? `The platform at ${platform} did not answer within ${TIMEOUT / 1000} seconds`
        : `Could not reach the platform at ${platform}`,
    )
  })
  const body: unknown = await response.json().catch(() => undefined)
  if (response.status === 404) return null
  if (response.ok) {
    const billing = decode(body)
    if (!billing) throw new BillingError("The platform sent an unexpected billing response")
    return billing
  }
  if (response.status === 401) throw new BillingError("The platform no longer accepts this device's key. Run `kete login` again.")
  const failure = Schema.decodeUnknownOption(ErrorResponse)(body)
  const detail = failure._tag === "Some" ? printable(failure.value.error.message) : `HTTP ${response.status}`
  const id = failure._tag === "Some" ? failure.value.error.request_id : undefined
  throw new BillingError(`The platform could not answer: ${detail}${id ? ` (request ${printable(id)})` : ""}`)
}

/** `value` when it is safe to open: https (http only for a loopback host), on the signed-in platform's origin. */
export function billingURL(value: string, platform: string) {
  if (!URL.canParse(value) || !URL.canParse(platform)) return undefined
  const url = new URL(value)
  if (url.protocol !== "https:" && !(url.protocol === "http:" && KeteOffline.isLoopbackHost(url.hostname))) return undefined
  if (url.origin !== new URL(platform).origin || url.username || url.password) return undefined
  return url.href
}

/** Below 20% of the allowance. Without an allowance there is nothing to be low on. */
export const low = (balance: number, allowance: number) => allowance > 0 && balance * 5 < allowance

/** `x-kete-credits-remaining` (a decimal number of credits) in micros, or undefined when absent or malformed. */
export function creditsHeader(value: string | null) {
  const match = /^(-?)(\d{1,11})(?:\.(\d{1,4}))?$/.exec(value ?? "")
  if (!match) return undefined
  const micros = Number(match[2]) * MICROS_PER_CREDIT + Number((match[3] ?? "").padEnd(4, "0"))
  return match[1] && micros > 0 ? -micros : micros
}

/** "1,234.56": credits, cut (not rounded up) to two decimals. */
export function credits(micros: number) {
  return (Math.trunc(micros / 100) / 100 || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })
}

const day = (value: string) => (Number.isNaN(Date.parse(value)) ? undefined : new Date(value).toISOString().slice(0, 10))

/** The notice for an active plan that ends within three days and doesn't renew (a pass, or a cancelled plan). */
export function passEnding(billing: Billing, now: number) {
  const end = billing.plan.period_end
  if (billing.plan.renews || billing.plan.status !== "active" || end === null) return undefined
  const left = Date.parse(end) - now
  if (!(left > 0 && left <= PASS_NOTICE)) return undefined
  return `Your ${printable(billing.plan.name)} plan ends on ${day(end)} and won't renew.`
}

const labels: Record<string, string> = {
  welcome: "Welcome",
  plan_monthly: "Monthly plan",
  pass: "Pass",
  topup: "Top-up",
  bonus: "Bonus",
  enterprise_pool: "Enterprise pool",
  adjustment: "Adjustment",
}

/** What `kete usage` prints. */
export function usageLines(billing: Billing) {
  const plan = billing.plan
  const end = plan.period_end === null ? undefined : day(plan.period_end)
  const hours = (seconds: number) => (seconds / 3600).toLocaleString("en-US", { maximumFractionDigits: 1 })
  return [
    `Organization: ${printable(billing.organization.name)}`,
    `Plan:         ${printable(plan.name)}${plan.status === "past_due" ? " (payment overdue)" : ""}${end ? `, ${plan.renews ? "renews" : "ends"} on ${end}` : ""}`,
    `Balance:      ${credits(billing.balance_micros)} credits`,
    ...(billing.buckets ?? []).map((bucket) => {
      const label = Object.hasOwn(labels, bucket.type) ? labels[bucket.type]! : printable(bucket.type)
      const expires = bucket.expires_at === null ? undefined : day(bucket.expires_at)
      const expiry = bucket.expires_at === null ? ", no expiry" : expires ? `, expires ${expires}` : ""
      return `  ${label.padEnd(15)} ${credits(bucket.remaining_micros)} of ${credits(bucket.granted_micros)} credits left${expiry}`
    }),
    ...(billing.buckets === null ? ["  Your role can't see the balance by type; ask an organization admin."] : []),
    ...(billing.cloud_hours
      ? [`Cloud hours:  ${hours(billing.cloud_hours.used_seconds)} of ${hours(billing.cloud_hours.included_seconds)} used`]
      : []),
  ]
}
