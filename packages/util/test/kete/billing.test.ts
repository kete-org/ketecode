import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { KeteAccount } from "@opencode/util/kete/account"
import { KeteBilling } from "@opencode/util/kete/billing"

const key = "kete_test_BILLING0123456789ab"
const org = "573b7e15-80c5-4db4-9e43-a8841b97f055"
const platform = "https://kete.example"
const now = Date.parse("2026-12-20T12:00:00Z")

const billing = (overrides: Record<string, unknown> = {}) => ({
  organization: { id: org, name: "Kete Labs" },
  plan: { slug: "pro", name: "Pro", status: "active", period_end: "2027-01-01T00:00:00Z", cancel_at_period_end: false, renews: true },
  balance_micros: 12_345_600,
  allowance_micros: 20_000_000,
  allowance_remaining_micros: 8_000_000,
  buckets: [
    { type: "plan_monthly", granted_micros: 20_000_000, remaining_micros: 8_000_000, expires_at: "2027-01-01T00:00:00Z" },
    { type: "topup", granted_micros: 5_000_000, remaining_micros: 4_345_600, expires_at: null },
  ],
  cloud_hours: { included_seconds: 36_000, used_seconds: 5_400 },
  entitlements: { "sdlc.cloud": true },
  billing_url: `${platform}/billing`,
  ...overrides,
})

const decode = (overrides: Record<string, unknown> = {}) => KeteBilling.decode(billing(overrides))!

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task()
})

async function account(signedIn = true) {
  const root = await mkdtemp(path.join(os.tmpdir(), "kete-billing-"))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const options = { config: path.join(root, "config"), data: path.join(root, "data"), native: undefined }
  if (signedIn)
    await KeteAccount.save(
      options,
      { platform_url: platform, gateway_url: "https://gateway.example", organization: { id: org, name: "Kete Labs" }, key_id: "k1", device_name: "test" },
      key,
    )
  return options
}

function answer(...replies: Array<() => Response | Promise<Response>>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetch = async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return replies[Math.min(calls.length, replies.length) - 1]!()
  }
  return { fetch, calls }
}

describe("refresh", () => {
  test("fetches with the account's key and caches the answer", async () => {
    const options = await account()
    const fake = answer(() => Response.json(billing({ future: 1 })))
    const outcome = await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })
    expect(outcome).toMatchObject({ kind: "ok", cached: { billing: { balance_micros: 12_345_600 } } })
    expect(fake.calls[0]!.url).toBe(`${platform}/api/v1/billing`)
    expect(new Headers(fake.calls[0]!.init.headers).get("authorization")).toBe(`Bearer ${key}`)
    expect(fake.calls[0]!.init.redirect).toBe("error")
    expect((await KeteBilling.load(options))?.cached.billing?.plan.name).toBe("Pro")
    expect(await readFile(KeteBilling.file(options.config, org), "utf8")).not.toContain(key)
  })

  test("uses a cached copy younger than maxAge, and fetches an older one", async () => {
    const options = await account()
    const fake = answer(() => Response.json(billing()))
    await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })
    await KeteBilling.refresh({ ...options, fetch: fake.fetch, now: now + 59 * 60_000, maxAge: KeteBilling.MAX_AGE })
    expect(fake.calls).toHaveLength(1)
    await KeteBilling.refresh({ ...options, fetch: fake.fetch, now: now + 61 * 60_000, maxAge: KeteBilling.MAX_AGE })
    expect(fake.calls).toHaveLength(2)
  })

  test("404 means billing is hidden, and that is remembered", async () => {
    const options = await account()
    const fake = answer(() => Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 }))
    expect(await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })).toMatchObject({ kind: "ok", cached: { billing: null } })
    await KeteBilling.refresh({ ...options, fetch: fake.fetch, now: now + 1000, maxAge: KeteBilling.MAX_AGE })
    expect(fake.calls).toHaveLength(1)
  })

  test("keeps the last copy when the platform fails, and never puts the key in the error", async () => {
    const options = await account()
    const fake = answer(
      () => Response.json(billing()),
      () => Response.json({ error: { code: "internal", message: "bo\u001bom", request_id: "r9" } }, { status: 500 }),
      () => Promise.reject(new Error(`connect failed ${key}`)),
      () => Response.json({ nonsense: true }),
    )
    await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })
    for (const _ of [1, 2, 3]) {
      const outcome = await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })
      if (outcome.kind !== "failed") throw new Error(`expected a failure, got ${outcome.kind}`)
      expect(outcome.cached?.billing?.plan.name).toBe("Pro")
      expect(outcome.error.message).not.toContain(key)
      expect(outcome.error.message).not.toContain("\u001b")
    }
    expect((await KeteBilling.load(options))?.cached.billing?.plan.name).toBe("Pro")
  })

  test("a cache that can't be written still gives the answer, and says so", async () => {
    const options = await account()
    await mkdir(KeteBilling.file(options.config, org), { recursive: true })
    const outcome = await KeteBilling.refresh({ ...options, fetch: answer(() => Response.json(billing())).fetch, now })
    expect(outcome).toMatchObject({ kind: "ok", cached: { billing: { balance_micros: 12_345_600 } } })
    expect(outcome.kind === "ok" && outcome.unsaved).toBeTruthy()
  })

  test("signed out: no request", async () => {
    const options = await account(false)
    const fake = answer(() => Response.json(billing()))
    expect(await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })).toEqual({ kind: "signed-out" })
    expect(fake.calls).toHaveLength(0)
  })

  test("a sign-out during the request leaves no cache behind", async () => {
    const options = await account()
    const fake = answer(async () => {
      await KeteAccount.clear(options, await KeteAccount.read(options))
      return Response.json(billing())
    })
    expect(await KeteBilling.refresh({ ...options, fetch: fake.fetch, now })).toEqual({ kind: "signed-out" })
    expect(await Bun.file(KeteBilling.file(options.config, org)).exists()).toBe(false)
  })
})

describe("billingURL", () => {
  test.each([
    [`${platform}/billing`, platform, true],
    ["http://localhost:3000/billing", "http://localhost:3000", true],
    ["https://evil.example/billing", platform, false],
    ["https://kete.example.evil.example/billing", platform, false],
    ["http://kete.example/billing", "http://kete.example", false],
    ["https://user:pw@kete.example/billing", platform, false],
    ["https://kete.example:8443/billing", platform, false],
    ["javascript:alert(1)", platform, false],
    ["not a url", platform, false],
  ])("%s on %s: %p", (url, origin, accepted) => {
    expect(KeteBilling.billingURL(url, origin) !== undefined).toBe(accepted)
  })
})

describe("low balance", () => {
  test("is below 20% of the allowance, and never without an allowance", () => {
    expect(KeteBilling.low(3_999_999, 20_000_000)).toBe(true)
    expect(KeteBilling.low(4_000_000, 20_000_000)).toBe(false)
    expect(KeteBilling.low(-1, 0)).toBe(false)
  })

  test("the gateway header is in credits; anything else is ignored", () => {
    expect(KeteBilling.creditsHeader("12.3456")).toBe(123_456)
    expect(KeteBilling.creditsHeader("0")).toBe(0)
    expect(KeteBilling.creditsHeader("-1.5")).toBe(-15_000)
    for (const bad of [null, "", "1e9", "NaN", "1.23456", "1,000"]) expect(KeteBilling.creditsHeader(bad)).toBeUndefined()
  })
})

describe("passEnding", () => {
  const pass = (plan: Record<string, unknown>) =>
    decode({ plan: { slug: "day-pass", name: "Week pass", status: "active", period_end: "2026-12-22T12:00:00Z", cancel_at_period_end: false, renews: false, ...plan } })

  test("within three days of the end of an active plan that doesn't renew", () => {
    expect(KeteBilling.passEnding(pass({}), now)).toBe("Your Week pass plan ends on 2026-12-22 and won't renew.")
  })
  test.each([
    ["renews", { renews: true }],
    ["not active", { status: "free" }],
    ["no end", { period_end: null }],
    ["already over", { period_end: "2026-12-20T11:59:59Z" }],
    ["further away", { period_end: "2026-12-23T12:00:01Z" }],
    ["not a date", { period_end: "soon" }],
  ])("no notice: %s", (_, plan) => {
    expect(KeteBilling.passEnding(pass(plan), now)).toBeUndefined()
  })
})

describe("usageLines", () => {
  test("plan, balance, buckets with expiry and cloud hours", () => {
    expect(KeteBilling.usageLines(decode())).toEqual([
      "Organization: Kete Labs",
      "Plan:         Pro, renews on 2027-01-01",
      "Balance:      1,234.56 credits",
      "  Monthly plan    800 of 2,000 credits left, expires 2027-01-01",
      "  Top-up          434.56 of 500 credits left, no expiry",
      "Cloud hours:  1.5 of 10 used",
    ])
  })

  test("without billing permission or cloud hours, those lines are left out or explained", () => {
    expect(
      KeteBilling.usageLines(
        decode({ buckets: null, cloud_hours: null, plan: { slug: "free", name: "Free", status: "free", period_end: null, cancel_at_period_end: false, renews: false } }),
      ),
    ).toEqual([
      "Organization: Kete Labs",
      "Plan:         Free",
      "Balance:      1,234.56 credits",
      "  Your role can't see the balance by type; ask an organization admin.",
    ])
  })

  test("platform text can't send escape sequences to the terminal", () => {
    const lines = KeteBilling.usageLines(
      decode({ organization: { id: org, name: "A\u001b[2J" }, buckets: [{ type: "new\u0007_kind", granted_micros: 1, remaining_micros: 1, expires_at: "\u001b]0;x" }] }),
    )
    expect(lines.join("")).not.toMatch(/[\x00-\x1f\x7f-\x9f]/)
  })

  test("says when a plan is past due or cancelled", () => {
    const plan = { slug: "pro", name: "Pro", period_end: "2027-01-01T00:00:00Z", cancel_at_period_end: true, renews: false }
    expect(KeteBilling.usageLines(decode({ plan: { ...plan, status: "active" } }))[1]).toBe("Plan:         Pro, ends on 2027-01-01")
    expect(KeteBilling.usageLines(decode({ plan: { ...plan, status: "past_due" } }))[1]).toBe("Plan:         Pro (payment overdue), ends on 2027-01-01")
  })
})
