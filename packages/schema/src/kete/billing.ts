// The `kete.billing` plugin RPC (core/src/kete/billing.ts, docs/platform/billing-v1.md): the balance the
// editors and the TUI show, and the notices they raise. Every text is ready to display and `url` is
// already checked to be a page on the signed-in platform. Served by the existing
// `POST /api/rpc/:rpcID/:method`; events arrive as `rpc.kete.billing.<name>`.

export * as KeteBillingRpc from "./billing.js"

import { Schema } from "effect"
import { Rpc } from "../rpc.js"
import { optional } from "../schema.js"

/** Without `available` there is nothing to show: signed out, unknown, or a platform without plans. */
export const Status = Schema.Struct({
  available: Schema.Boolean,
  plan: optional(Schema.String),
  /** The spendable balance in credits, e.g. "1,234.56". */
  credits: optional(Schema.String),
  /** Below 20% of the plan's allowance. */
  low: optional(Schema.Boolean),
  url: optional(Schema.String),
}).annotate({ identifier: "KeteBilling.Status" })
export type Status = typeof Status.Type

/** `low-balance` and `plan-ending` come once per session; the other two when the gateway refuses a request. */
export const Notice = Schema.Struct({
  sessionID: Schema.String,
  kind: Schema.Literals(["low-balance", "plan-ending", "credits-exhausted", "spend-limit"]),
  message: Schema.String,
  url: optional(Schema.String),
}).annotate({ identifier: "KeteBilling.Notice" })
export type Notice = typeof Notice.Type

export const ID = "kete.billing"

export const Definition = Rpc.define({
  id: ID,
  methods: { status: { input: Schema.Struct({}), output: Status } },
  events: { changed: { schema: Status }, notice: { schema: Notice } },
})

const decodeNotice = Schema.decodeUnknownOption(Notice)

/**
 * The advance warning an event carries, if any (low balance, plan ending). A refused request's notice is
 * left out: clients that show the conversation already show it there, as the session error.
 */
export function warning(event: { readonly type: string; readonly data?: unknown }) {
  if (event.type !== `rpc.${ID}.notice`) return undefined
  const notice = decodeNotice(event.data)
  if (notice._tag === "None") return undefined
  return notice.value.kind === "low-balance" || notice.value.kind === "plan-ending" ? notice.value : undefined
}
