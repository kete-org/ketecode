// The balance, billing notices and out-of-credit handling (docs/platform/billing-v1.md). Signed in with
// `kete login`, the plan, balance and entitlements are read at startup and hourly through the shared
// cache (@opencode/util/kete/billing); a platform without pricing (404), offline mode and signed out
// all mean "nothing to show". Nothing here blocks work: the gateway decides, this only informs.
//
// - Every gateway response carries `x-kete-credits-remaining` (credits left after holding the request's
//   worst-case cost), so the shown balance follows the session. Below 20% of the plan's allowance, and
//   when a plan that doesn't renew ends within three days, one notice per session (subagents share
//   their root session's).
// - A refusal (x-kete-error-code, kete-code-platform docs/gateway.md) gets a message with the billing
//   link, or the organization admin for a spending limit, and is never retried as it is.
// - Out of credits with a cheaper model suggested by the gateway: the user is asked, and only their yes
//   switches the session's model and sends the step again. Unattended runs, jobs, subagents and
//   platform-managed agents (whose model the organization chose) are never asked and never switched.
//
// The entitlements are cached but gate nothing yet: no feature they name exists in this runtime.
// Job mode reads no account and shows nothing; only the messages above apply.

export * as KeteBillingPlugin from "./billing.js"

import { define } from "@opencode/plugin/effect/plugin"
import { KeteBillingRpc } from "@opencode/schema/kete/billing"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { KeteAccount } from "@opencode/util/kete/account"
import { KeteBilling } from "@opencode/util/kete/billing"
import { Brand } from "@opencode/util/kete/brand"
import { KeteJobMode } from "@opencode/util/kete/job-mode"
import { printable } from "@opencode/util/kete/share"
import { Duration, Effect, Option, Schedule, Stream } from "effect"
import { Config } from "../config.js"
import { Form } from "../form.js"
import type { SessionSchema } from "../session/schema.js"
import { KeteGateway } from "./gateway.js"
import { KeteOffline } from "./offline.js"
import { agentIDHeader, errorCodeHeader, rewriteErrorBody } from "./sync/plugin.js"
import { KeteUnattendedPolicy } from "./unattended-policy.js"

export const id = "kete.billing"
export const creditsHeader = "x-kete-credits-remaining"
/** Gateway refusals (kete-code-platform apps/gateway/src/errors/errors.ts). */
export const refusals = { credits: "kete_credits_exhausted", limit: "kete_spend_limit_exceeded" } as const
/** The question form's `metadata.kete`. */
export const FORM_KIND = "credits-fallback"
/** Longest parent chain walked to the root session. */
const MAX_DEPTH = 32

export type Options = {
  readonly account?: KeteAccount.Options & Pick<KeteBilling.Options, "fetch">
  readonly interval?: Duration.Input
  readonly now?: () => number
  readonly environment?: Record<string, string | undefined>
  /** Asks whether to continue on `model`; the default is a question form. */
  readonly ask?: (input: { sessionID: SessionSchema.ID; model: string; message: string }) => Effect.Effect<boolean>
}

const record = (value: unknown) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {})
const short = (value: unknown) => (typeof value === "string" && value.length <= 200 ? printable(value) : undefined)

/** The details the gateway puts in a refusal: on `error`, or in `error.details[0].metadata` in Gemini's shape. */
export function refusalDetails(body: string) {
  const parsed: unknown = (() => {
    try {
      return JSON.parse(body)
    } catch {
      return undefined
    }
  })()
  const error = record(record(parsed).error)
  const fields = { ...error, ...record(record(Array.isArray(error.details) ? error.details[0] : undefined).metadata) }
  const credits = short(fields.balance_credits)
  return {
    model: short(fields.suggested_model),
    credits: KeteBilling.creditsHeader(credits ?? null) === undefined ? undefined : credits,
    url: short(fields.topup_url),
  }
}

export function make(options: Options = {}) {
  const environment = options.environment ?? process.env
  const now = options.now ?? Date.now
  return define({
    id,
    effect: Effect.fn("KeteBilling.Plugin")(function* (ctx) {
      const config = yield* Config.Service
      const forms = Option.getOrUndefined(yield* Effect.serviceOption(Form.Service))
      const jobMode = KeteJobMode.enabled(environment)
      const account = options.account ?? (jobMode ? undefined : KeteAccount.defaults())
      const state = {
        platform: undefined as string | undefined,
        billing: undefined as KeteBilling.Billing | undefined,
      }
      const url = () => state.billing && state.platform && KeteBilling.billingURL(state.billing.billing_url, state.platform)
      const status = (): KeteBillingRpc.Status => {
        const billing = state.billing
        if (!billing) return { available: false }
        return {
          available: true,
          plan: printable(billing.plan.name),
          credits: KeteBilling.credits(billing.balance_micros),
          low: KeteBilling.low(billing.balance_micros, billing.allowance_micros),
          url: url(),
        }
      }
      const registration = yield* ctx.rpc
        .register(KeteBillingRpc.Definition, { status: () => Effect.sync(status) })
        .pipe(Effect.orDie)
      const announce = Effect.suspend(() => registration.events.emit("changed", status())).pipe(
        Effect.catchCause((cause) => Effect.logWarning("failed to announce the balance", { cause })),
      )
      const set = (platform: string | undefined, billing: KeteBilling.Billing | undefined) =>
        Effect.suspend(() => {
          const before = JSON.stringify(status())
          state.platform = platform
          state.billing = billing
          return JSON.stringify(status()) === before ? Effect.void : announce
        })

      if (account && !jobMode) {
        yield* Effect.tryPromise(() => KeteBilling.load(account)).pipe(
          // Not announced: another folder's session may already have shown a newer balance.
          Effect.map((loaded) => {
            state.platform = loaded?.platform
            state.billing = loaded?.cached.billing ?? undefined
          }),
          Effect.catch((cause) => Effect.logWarning(`${Brand.displayName} billing cache unavailable`, { cause })),
        )
        const refresh = Effect.gen(function* () {
          if (yield* KeteOffline.active(config, environment)) return
          const outcome = yield* Effect.tryPromise(() =>
            KeteBilling.refresh({ ...account, now: now(), maxAge: KeteBilling.MAX_AGE }),
          )
          if (outcome.kind === "signed-out") return yield* set(undefined, undefined)
          if (outcome.kind === "failed")
            yield* Effect.logWarning(`${Brand.displayName} billing could not be read; using the last copy`, { error: outcome.error.message })
          yield* set(outcome.platform, outcome.cached?.billing ?? undefined)
        }).pipe(Effect.catch((cause) => Effect.logWarning(`${Brand.displayName} billing refresh failed`, { cause })))
        yield* refresh.pipe(Effect.repeat(Schedule.spaced(options.interval ?? Duration.millis(KeteBilling.MAX_AGE))), Effect.forkScoped)
        // `kete login` already refreshed the cache, and `kete logout` removed it (kete/account.ts).
        yield* ctx.event.subscribe().pipe(
          Stream.filter((event) => event.type === "rpc.kete.account.changed"),
          Stream.runForEach(() => refresh),
          Effect.catchCause((cause) => Effect.logWarning("account change billing refresh stopped", { cause })),
          Effect.forkScoped({ startImmediately: true }),
        )
      }

      const lookup = (sessionID: SessionSchema.ID) => ctx.session.get({ sessionID }).pipe(Effect.option)
      const root = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
        let current = sessionID
        for (let depth = 0; depth < MAX_DEPTH; depth++) {
          const session: Option.Option<SessionSchema.Info> = yield* lookup(current)
          if (Option.isNone(session) || session.value.parentID === undefined) return current
          current = session.value.parentID
        }
        return current
      })
      /** Notices already raised, as `<root session>:<kind>`. */
      const raised = new Set<string>()
      const notify = Effect.fnUntraced(function* (sessionID: SessionSchema.ID, kind: KeteBillingRpc.Notice["kind"], message: string) {
        const owner = yield* root(sessionID)
        if (raised.has(`${owner}:${kind}`)) return
        raised.add(`${owner}:${kind}`)
        yield* registration.events
          .emit("notice", { sessionID: owner, kind, message, url: kind === "spend-limit" ? undefined : url() })
          .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to raise a billing notice", { cause })))
      })
      const topUp = (link: string | undefined) =>
        link ? `Top up or change your plan at ${link}.` : `Run \`${Brand.cliName} billing\` to top up or change your plan.`

      /** Sessions whose last step was refused for credits, with the model to offer; the retry hook takes it. */
      const refused = new Map<string, { readonly model: string; readonly message: string }>()
      const gateway = { providerID: KeteGateway.providerID }

      yield* ctx.session.hook(
        "http.response",
        (evt) =>
          Effect.gen(function* () {
            if (evt.model.providerID !== KeteGateway.providerID) return
            if (evt.kind === "primary") refused.delete(evt.sessionID)
            if (evt.response.ok) {
              const billing = state.billing
              if (!billing) return
              const balance = KeteBilling.creditsHeader(evt.response.headers.get(creditsHeader))
              if (balance !== undefined) {
                yield* set(state.platform, { ...billing, balance_micros: balance })
                if (KeteBilling.low(balance, billing.allowance_micros))
                  yield* notify(evt.sessionID, "low-balance", `Your credit balance is low: ${KeteBilling.credits(balance)} credits left. ${topUp(url())}`)
              }
              const ending = KeteBilling.passEnding(billing, now())
              if (ending) yield* notify(evt.sessionID, "plan-ending", ending)
              return
            }
            const code = evt.response.headers.get(errorCodeHeader)
            if (code !== refusals.credits && code !== refusals.limit) return
            const body = yield* Effect.promise(() => evt.response.text().catch(() => ""))
            const details = refusalDetails(body)
            const link = url() ?? (details.url && state.platform ? KeteBilling.billingURL(details.url, state.platform) : undefined)
            const problem = `Your credit balance${details.credits ? ` (${details.credits} credits)` : ""} doesn't cover this request. ${topUp(link)}`
            const message =
              code === refusals.limit
                ? "You've reached the spending limit your organization set. Contact your organization admin to raise it."
                : `${problem}${details.model ? ` Or switch to ${details.model}, which costs less.` : ""}`
            const headers = new Headers(evt.response.headers)
            headers.set("x-should-retry", "false")
            headers.delete("content-length")
            headers.delete("content-encoding")
            evt.response = new Response(rewriteErrorBody(body, message), {
              status: evt.response.status,
              statusText: evt.response.statusText,
              headers,
            })
            if (evt.kind === "primary" && code === refusals.credits && details.model && !evt.request.headers.has(agentIDHeader))
              refused.set(evt.sessionID, { model: details.model, message: problem })
            yield* notify(evt.sessionID, code === refusals.credits ? "credits-exhausted" : "spend-limit", message)
          }),
        gateway,
      )

      const ask =
        options.ask ??
        ((input: { sessionID: SessionSchema.ID; model: string; message: string }) =>
          Effect.gen(function* () {
            if (!forms) return false
            const accept = `Continue on ${input.model}`
            const answer = yield* forms
              .ask({
                sessionID: input.sessionID,
                title: "Continue on another model?",
                // Kind `question`: every client shows it, and `kete run` cancels it with a message.
                metadata: { kind: "question", kete: FORM_KIND },
                fields: [
                  {
                    key: "q0",
                    type: "string",
                    title: "Out of credits",
                    description: `${input.message}\n\n${input.model} costs less. Continue this session on it?`,
                    options: [
                      { value: accept, label: accept, description: "Switches this session's model and sends the request again" },
                      { value: "Stop", label: "Stop", description: "Keeps the model and ends this turn" },
                    ],
                    custom: false,
                  },
                ],
              })
              .pipe(Effect.orDie)
            return answer.status === "answered" && answer.answer.q0 === accept
          }))

      /** Whether a person can answer for this session: a root session that isn't unattended. */
      const interactive = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
        const session = yield* lookup(sessionID)
        if (jobMode || Option.isNone(session) || session.value.parentID !== undefined) return false
        return (yield* KeteUnattendedPolicy.resolve(lookup, sessionID)).kind === "interactive"
      })

      yield* ctx.session.hook(
        "retry",
        (evt) =>
          Effect.gen(function* () {
            const offer = refused.get(evt.sessionID)
            if (!offer) return
            refused.delete(evt.sessionID)
            evt.decision = { retry: false }
            if (offer.model === evt.model.id || !(yield* interactive(evt.sessionID))) return
            const models = yield* ctx.model.list()
            if (!models.data.some((model) => model.providerID === KeteGateway.providerID && model.id === offer.model)) return
            if (!(yield* ask({ sessionID: evt.sessionID, ...offer }))) return
            yield* ctx.session.switchModel({
              sessionID: evt.sessionID,
              model: { providerID: Provider.ID.make(KeteGateway.providerID), id: Model.ID.make(offer.model) },
            })
            evt.decision = { retry: true, delay: 0 }
          }).pipe(Effect.catch((cause) => Effect.logWarning("could not offer another model", { cause }))),
        gateway,
      )
    }),
  })
}

export const Plugin = make()
