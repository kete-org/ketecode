import { afterEach, describe, expect } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Queue, Stream } from "effect"
import { Config } from "@opencode/core/config"
import { KeteBillingPlugin } from "@opencode/core/kete/billing"
import type { Plugin } from "@opencode/plugin/effect"
import type { SessionHttpResponse, SessionRetry } from "@opencode/plugin/effect/session"
import { KeteAccount } from "@opencode/util/kete/account"
import { KeteBilling } from "@opencode/util/kete/billing"
import { it } from "../lib/effect"
import { host } from "../plugin/host"

const org = "573b7e15-80c5-4db4-9e43-a8841b97f055"
const platform = "https://kete.example"
const key = "kete_test_COREBILLING0123456789"
const now = Date.parse("2026-12-20T12:00:00Z")

const billing = {
  organization: { id: org, name: "Kete Labs" },
  plan: { slug: "pro", name: "Pro", status: "active", period_end: "2027-01-10T00:00:00Z", cancel_at_period_end: false, renews: true },
  balance_micros: 10_000_000,
  allowance_micros: 10_000_000,
  allowance_remaining_micros: 10_000_000,
  buckets: null,
  cloud_hours: null,
  entitlements: { "sdlc.cloud": false },
  billing_url: `${platform}/billing`,
}

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task()
})

type Session = { id: string; parentID?: string; metadata?: Record<string, unknown> }

const start = (
  options: {
    reply?: () => Response
    signedIn?: boolean
    sessions?: Session[]
    /** "never": the question is left unanswered. */
    answer?: boolean | "never"
    models?: ReadonlyArray<Record<string, unknown>>
    environment?: Record<string, string>
    /** Puts a folder where the cache file goes, so writing it fails. */
    blockCache?: boolean
    config?: Parameters<typeof Config.testLayer>[0]
  } = {},
) =>
  Effect.gen(function* () {
    const root = yield* Effect.promise(() => mkdtemp(path.join(os.tmpdir(), "kete-core-billing-")))
    cleanup.push(() => rm(root, { recursive: true, force: true }))
    const account = { config: path.join(root, "config"), data: path.join(root, "data"), native: undefined }
    if (options.signedIn !== false)
      yield* Effect.promise(() =>
        KeteAccount.save(
          account,
          { platform_url: platform, gateway_url: "https://gateway.example", organization: { id: org, name: "Kete Labs" }, key_id: "k1", device_name: "test" },
          key,
        ),
      )
    if (options.blockCache)
      yield* Effect.promise(() => mkdir(KeteBilling.file(account.config, org), { recursive: true }))
    const sessions = new Map((options.sessions ?? [{ id: "ses_1" }]).map((session) => [session.id, session]))
    const hooks = new Map<string, { callback: (evt: never) => Effect.Effect<void>; providerID?: string }>()
    const emitted: Array<{ name: string; data: Record<string, unknown> }> = []
    const asked: Array<{ sessionID: string; model: string }> = []
    const switched: unknown[] = []
    const events = yield* Queue.unbounded<{ type: string }>()
    const fetches = { count: 0 }
    const clock = { now }
    let status: () => Effect.Effect<unknown> = () => Effect.die("not registered")
    const ctx = host({
      rpc: Object.assign(() => Effect.die("unused"), {
        register: (_: unknown, handlers: { status: typeof status }) =>
          Effect.sync(() => {
            status = handlers.status
            return {
              dispose: Effect.void,
              events: { emit: (name: string, data: Record<string, unknown>) => Effect.sync(() => void emitted.push({ name, data })) },
            }
          }),
      }) as unknown as Plugin.Context["rpc"],
      event: { subscribe: () => Stream.fromQueue(events) } as unknown as Plugin.Context["event"],
      model: {
        list: () => Effect.succeed({ data: options.models ?? [model("claude-haiku-4-5", 1, 5), model("claude-sonnet-4-5", 3, 15)] }),
      } as unknown as Plugin.Context["model"],
      session: {
        get: (input: { sessionID: string }) => {
          const found = sessions.get(input.sessionID)
          return found ? Effect.succeed(found) : Effect.fail(new Error("no session"))
        },
        switchModel: (input: unknown) => Effect.sync(() => void switched.push(input)),
        hook: (name: string, callback: (evt: never) => Effect.Effect<void>, scope?: { providerID?: string }) =>
          Effect.sync(() => void hooks.set(name, { callback, providerID: scope?.providerID })),
      } as unknown as Plugin.Context["session"],
    })
    yield* KeteBillingPlugin.make({
      account: {
        ...account,
        fetch: async () => {
          fetches.count++
          return options.reply?.() ?? Response.json(billing)
        },
      },
      now: () => clock.now,
      balanceInterval: 20,
      askTimeout: 20,
      environment: options.environment ?? {},
      ask: (input) =>
        Effect.suspend(() => {
          asked.push({ sessionID: input.sessionID, model: input.model })
          return options.answer === "never" ? Effect.never : Effect.succeed(options.answer ?? false)
        }),
    })
      .effect(ctx)
      .pipe(Effect.provide(Config.testLayer(options.config ?? [])))
    const respond = (response: Response, input: { sessionID?: string; kind?: string; agentHeader?: boolean } = {}) =>
      Effect.gen(function* () {
        const evt = {
          sessionID: input.sessionID ?? "ses_1",
          agent: "build",
          model: { id: "claude-sonnet-4-5", providerID: "kete" },
          kind: input.kind ?? "primary",
          request: new Request("https://gateway.example/v1/messages", { headers: input.agentHeader ? { "x-kete-agent-id": "a1" } : {} }),
          response,
        } as unknown as { -readonly [Key in keyof SessionHttpResponse]: SessionHttpResponse[Key] }
        yield* hooks.get("http.response")!.callback(evt as never)
        return evt.response
      })
    const retry = (sessionID = "ses_1") =>
      Effect.gen(function* () {
        const evt = {
          sessionID,
          agent: "build",
          model: { id: "claude-sonnet-4-5", providerID: "kete" },
          error: { type: "unknown", message: "" },
          attempt: 1,
          decision: { retry: false },
        } as unknown as SessionRetry
        yield* hooks.get("retry")!.callback(evt as never)
        return evt.decision
      })
    const read = () => status().pipe(Effect.map((value) => value as Record<string, unknown>))
    const available = eventually(read(), (value) => value.available === true)
    const notices = () => emitted.filter((event) => event.name === "notice").map((event) => event.data)
    return { hooks, notices, asked, switched, events, fetches, clock, account, status: read, available, respond, retry }
  })

const model = (id: string, input: number, output: number, providerID = "kete") => ({
  id,
  providerID,
  name: id,
  cost: [{ input, output, cache: { read: 0, write: 0 } }],
})

const eventually = <A>(effect: Effect.Effect<A>, ready: (value: A) => boolean) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 400; attempt++) {
      const value = yield* effect
      if (ready(value)) return value
      yield* Effect.promise(() => Bun.sleep(5))
    }
    return yield* Effect.die(new Error("timed out"))
  })

const ok = (credits?: string) => new Response("{}", { headers: credits === undefined ? {} : { "x-kete-credits-remaining": credits } })

const refused = (code = "kete_credits_exhausted", fields: Record<string, unknown> = { suggested_model: "claude-haiku-4-5" }) =>
  Response.json(
    { type: "error", error: { type: "billing_error", message: "gateway text", balance_credits: "12.5", ...fields } },
    { status: 402, headers: { "x-kete-error-code": code } },
  )
const text = (response: Response) =>
  Effect.promise(async () => ((await response.json()) as { error: { message: string } }).error.message)

const LINK = "Top up or change your plan at https://kete.example/billing."

describe("balance", () => {
  it.live("status follows the platform's balance, never the gateway's figure after its hold", () =>
    Effect.gen(function* () {
      const platformBalance = { micros: 10_000_000 }
      const h = yield* start({ reply: () => Response.json({ ...billing, balance_micros: platformBalance.micros }) })
      expect(yield* h.available).toEqual({ available: true, plan: "Pro", credits: "1,000", low: false, url: `${platform}/billing` })
      platformBalance.micros = 9_502_500
      h.clock.now += 60_000
      yield* h.respond(ok("120"))
      expect(yield* eventually(h.status(), (value) => value.credits !== "1,000")).toMatchObject({ credits: "950.25", low: false })
      expect(h.notices()).toEqual([])
      expect([...h.hooks.values()].map((hook) => hook.providerID)).toEqual(["kete", "kete"])
    }),
  )

  it.live("a low balance warns once per session, subagents included", () =>
    Effect.gen(function* () {
      const platformBalance = { micros: 2_000_000 }
      const h = yield* start({
        sessions: [{ id: "ses_1" }, { id: "ses_child", parentID: "ses_1" }, { id: "ses_2" }],
        reply: () => Response.json({ ...billing, balance_micros: platformBalance.micros }),
      })
      yield* h.available
      // Exactly 20% isn't low, whatever the gateway holds back.
      yield* h.respond(ok("0"))
      yield* Effect.promise(() => Bun.sleep(60))
      expect(h.notices()).toEqual([])
      platformBalance.micros = 1_999_000
      h.clock.now += 60_000
      yield* h.respond(ok("0"), { sessionID: "ses_child" })
      yield* h.respond(ok("0"))
      yield* eventually(Effect.sync(h.notices), (notices) => notices.length === 1)
      yield* h.respond(ok("0"), { sessionID: "ses_2" })
      yield* eventually(Effect.sync(h.notices), (notices) => notices.length === 2)
      expect(h.notices().map((notice) => [notice.sessionID, notice.kind])).toEqual([
        ["ses_1", "low-balance"],
        ["ses_2", "low-balance"],
      ])
      expect(h.notices()[0]!.message).toBe(`Your credit balance is low: 199.9 credits left. ${LINK}`)
    }),
  )

  it.live("many responses ask the platform once per interval, and once more after the last", () =>
    Effect.gen(function* () {
      const h = yield* start()
      yield* h.available
      h.clock.now += 60_000
      for (let index = 0; index < 20; index++) yield* h.respond(ok("900"))
      yield* eventually(Effect.sync(() => h.fetches.count), (count) => count === 2)
      h.clock.now += 60_000
      yield* eventually(Effect.sync(() => h.fetches.count), (count) => count === 3)
      h.clock.now += 60_000
      yield* Effect.promise(() => Bun.sleep(100))
      expect(h.fetches.count).toBe(3)
    }),
  )

  it.live("no warning on a balance the platform couldn't confirm", () =>
    Effect.gen(function* () {
      const down = { value: false }
      const h = yield* start({
        reply: () => (down.value ? new Response("{}", { status: 500 }) : Response.json({ ...billing, balance_micros: 1_000 })),
      })
      yield* h.available
      down.value = true
      h.clock.now += 60_000
      yield* h.respond(ok("0.1"))
      yield* eventually(Effect.sync(() => h.fetches.count), (count) => count >= 2)
      yield* Effect.promise(() => Bun.sleep(20))
      expect(h.notices()).toEqual([])
      expect(yield* h.status()).toMatchObject({ available: true })
    }),
  )

  it.live("an older cached copy never replaces a newer balance", () =>
    Effect.gen(function* () {
      const platformBalance = { micros: 9_000_000, down: false }
      const h = yield* start({
        reply: () =>
          platformBalance.down ? new Response("{}", { status: 500 }) : Response.json({ ...billing, balance_micros: platformBalance.micros }),
      })
      yield* h.available
      const file = KeteBilling.file(h.account.config, org)
      const old = yield* Effect.promise(() => Bun.file(file).text())
      platformBalance.micros = 5_000_000
      h.clock.now += 60_000
      yield* h.respond(ok("0"))
      yield* eventually(h.status(), (value) => value.credits === "500")
      yield* Effect.promise(() => Bun.write(file, old))
      platformBalance.down = true
      const before = h.fetches.count
      h.clock.now += 60_000
      yield* h.respond(ok("0"))
      yield* eventually(Effect.sync(() => h.fetches.count), (count) => count > before)
      yield* Effect.promise(() => Bun.sleep(20))
      expect(yield* h.status()).toMatchObject({ credits: "500" })
    }),
  )

  it.live("a cache that can't be written doesn't hide the balance", () =>
    Effect.gen(function* () {
      const h = yield* start({ blockCache: true })
      expect(yield* h.available).toMatchObject({ credits: "1,000" })
    }),
  )

  it.live("no warning without an allowance, or without the header", () =>
    Effect.gen(function* () {
      const none = yield* start({ reply: () => Response.json({ ...billing, allowance_micros: 0 }) })
      yield* none.available
      yield* none.respond(ok("0.1"))
      yield* Effect.promise(() => Bun.sleep(40))
      expect(none.notices()).toEqual([])
      const absent = yield* start({ reply: () => Response.json({ ...billing, balance_micros: 1_000 }) })
      yield* absent.available
      yield* absent.respond(ok())
      yield* Effect.promise(() => Bun.sleep(40))
      expect(absent.notices()).toEqual([])
    }),
  )

  it.live("a pass about to end is announced once per session", () =>
    Effect.gen(function* () {
      const plan = { ...billing.plan, name: "Week pass", renews: false, period_end: "2026-12-22T00:00:00Z" }
      const h = yield* start({ reply: () => Response.json({ ...billing, plan }) })
      yield* h.available
      yield* h.respond(ok("900"))
      yield* h.respond(ok("900"))
      yield* eventually(Effect.sync(h.notices), (notices) => notices.length > 0)
      yield* Effect.promise(() => Bun.sleep(60))
      expect(h.notices()).toEqual([
        { sessionID: "ses_1", kind: "plan-ending", message: "Your Week pass plan ends on 2026-12-22 and won't renew.", url: `${platform}/billing` },
      ])
    }),
  )

  it.live("signed out or a platform without pricing: nothing to show, nothing raised", () =>
    Effect.gen(function* () {
      const hidden = yield* start({ reply: () => new Response("{}", { status: 404 }) })
      yield* eventually(Effect.sync(() => hidden.fetches.count), (count) => count === 1)
      yield* hidden.respond(ok("0"))
      expect(yield* hidden.status()).toEqual({ available: false })
      expect(hidden.notices()).toEqual([])
      const signedOut = yield* start({ signedIn: false })
      expect(yield* signedOut.status()).toEqual({ available: false })
      expect(signedOut.fetches.count).toBe(0)
    }),
  )

  it.live("signing out from a client clears it", () =>
    Effect.gen(function* () {
      const h = yield* start()
      yield* h.available
      yield* Effect.promise(async () => KeteAccount.clear(h.account, await KeteAccount.read(h.account)))
      yield* Queue.offer(h.events, { type: "rpc.kete.account.changed" })
      yield* eventually(h.status(), (value) => value.available === false)
      expect(h.fetches.count).toBe(1)
    }),
  )

  it.live("offline mode and job mode send nothing", () =>
    Effect.gen(function* () {
      for (const variable of ["OPENCODE_OFFLINE", "OPENCODE_JOB_MODE"]) {
        const h = yield* start({ environment: { [variable]: "1" } })
        yield* Effect.promise(() => Bun.sleep(20))
        expect(h.fetches.count).toBe(0)
      }
    }),
  )
})

describe("a refused request", () => {
  it.live("says what to do, with the billing link and the cheaper model", () =>
    Effect.gen(function* () {
      const h = yield* start()
      yield* h.available
      const response = yield* h.respond(refused())
      expect(response.status).toBe(402)
      expect(response.headers.get("x-should-retry")).toBe("false")
      const message = yield* text(response)
      expect(message).toBe(`Your credit balance (12.5 credits) doesn't cover this request. ${LINK} Or switch to claude-haiku-4-5, which costs less.`)
      expect(h.notices()).toEqual([{ sessionID: "ses_1", kind: "credits-exhausted", message, url: `${platform}/billing` }])
    }),
  )

  it.live("each refused turn is told, but one turn's parallel requests only once", () =>
    Effect.gen(function* () {
      const h = yield* start({ sessions: [{ id: "ses_1" }, { id: "ses_child", parentID: "ses_1" }] })
      yield* h.available
      yield* h.respond(refused())
      yield* h.respond(refused(), { sessionID: "ses_child" })
      expect(h.notices()).toHaveLength(1)
      h.clock.now += 10 * 60_000
      yield* h.respond(refused())
      yield* h.respond(refused("kete_spend_limit_exceeded", {}))
      expect(h.notices().map((notice) => notice.kind)).toEqual(["credits-exhausted", "credits-exhausted", "spend-limit"])
    }),
  )

  it.live("another model is only suggested when it is known to cost less and can be chosen", () =>
    Effect.gen(function* () {
      const cases = [
        { models: [model("claude-haiku-4-5", 3, 15), model("claude-sonnet-4-5", 3, 15)] },
        { models: [model("claude-haiku-4-5", 1, 20), model("claude-sonnet-4-5", 3, 15)] },
        { models: [{ id: "claude-haiku-4-5", providerID: "kete", cost: [] }, model("claude-sonnet-4-5", 3, 15)] },
        { models: [model("claude-haiku-4-5", 1, 5, "anthropic"), model("claude-sonnet-4-5", 3, 15)] },
        { request: { agentHeader: true } },
      ]
      for (const item of cases) {
        const h = yield* start({ answer: true, models: item.models })
        yield* h.available
        expect(yield* text(yield* h.respond(refused(), item.request))).toBe(
          `Your credit balance (12.5 credits) doesn't cover this request. ${LINK}`,
        )
        expect(yield* h.retry()).toEqual({ retry: false })
        expect(h.asked).toEqual([])
      }
    }),
  )

  it.live("a link on another origin is never shown; without billing details it names the command", () =>
    Effect.gen(function* () {
      const h = yield* start({ reply: () => new Response("{}", { status: 404 }) })
      const message = yield* text(yield* h.respond(refused("kete_credits_exhausted", { topup_url: "https://evil.example/billing", balance_credits: "\u001b[2J" })))
      expect(message).toBe("Your credit balance doesn't cover this request. Run `kete billing` to top up or change your plan.")
    }),
  )

  it.live("Gemini's error shape carries the same details", () =>
    Effect.gen(function* () {
      const h = yield* start({ answer: true })
      yield* h.available
      const body = { error: { code: 402, message: "x", details: [{ reason: "CREDITS_EXHAUSTED", metadata: { suggested_model: "claude-haiku-4-5", balance_credits: "3" } }] } }
      const response = Response.json(body, { status: 402, headers: { "x-kete-error-code": "kete_credits_exhausted" } })
      expect(yield* text(yield* h.respond(response))).toContain("(3 credits)")
      expect(yield* h.retry()).toEqual({ retry: true, delay: 0 })
    }),
  )

  it.live("a spending limit sends the user to their admin and offers no model", () =>
    Effect.gen(function* () {
      const h = yield* start({ answer: true })
      yield* h.available
      const message = yield* text(yield* h.respond(refused("kete_spend_limit_exceeded", {})))
      expect(message).toBe("You've reached the spending limit your organization set. Contact your organization admin to raise it.")
      expect(yield* h.retry()).toEqual({ retry: false })
      expect(h.asked).toEqual([])
    }),
  )

  it.live("any other error passes through untouched", () =>
    Effect.gen(function* () {
      const h = yield* start()
      const response = refused("kete_model_not_in_plan")
      expect(yield* h.respond(response)).toBe(response)
    }),
  )
})

describe("continuing on the cheaper model", () => {
  it.live("only after the user says yes", () =>
    Effect.gen(function* () {
      const yes = yield* start({ answer: true })
      yield* yes.available
      yield* yes.respond(refused())
      expect(yield* yes.retry()).toEqual({ retry: true, delay: 0 })
      expect(yes.asked).toEqual([{ sessionID: "ses_1", model: "claude-haiku-4-5" }])
      expect(yes.switched).toEqual([{ sessionID: "ses_1", model: { providerID: "kete", id: "claude-haiku-4-5" } }])
      // Answered once: an unrelated later failure asks nothing.
      expect(yield* yes.retry()).toEqual({ retry: false })

      const no = yield* start({ answer: false })
      yield* no.available
      yield* no.respond(refused())
      expect(yield* no.retry()).toEqual({ retry: false })
      expect(no.asked).toHaveLength(1)
      expect(no.switched).toEqual([])
    }),
  )

  it.live("a question nobody answers ends the turn instead of blocking it", () =>
    Effect.gen(function* () {
      const h = yield* start({ answer: "never" })
      yield* h.available
      yield* h.respond(refused())
      expect(yield* h.retry()).toEqual({ retry: false })
      expect(h.asked).toHaveLength(1)
      expect(h.switched).toEqual([])
    }),
  )

  it.live("never asked: unattended, subagent, managed agent, unknown or same model, auxiliary request", () =>
    Effect.gen(function* () {
      const cases = [
        { sessions: [{ id: "ses_1", metadata: { "kete.unattended": { version: 1 } } }] },
        { sessions: [{ id: "ses_root" }, { id: "ses_1", parentID: "ses_root" }] },
        { sessions: [] },
        { request: { agentHeader: true } },
        { request: { kind: "title" } },
        { model: "not-in-the-catalog" },
        { model: "claude-sonnet-4-5" },
        { environment: { OPENCODE_JOB_MODE: "1" } },
      ]
      for (const item of cases) {
        const h = yield* start({ answer: true, sessions: item.sessions, environment: item.environment })
        yield* h.respond(refused("kete_credits_exhausted", { suggested_model: item.model ?? "claude-haiku-4-5" }), item.request)
        expect(yield* h.retry()).toEqual({ retry: false })
        expect(h.asked).toEqual([])
        expect(h.switched).toEqual([])
      }
    }),
  )
})
