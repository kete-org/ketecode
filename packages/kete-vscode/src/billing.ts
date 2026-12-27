// The credit balance and billing notices from the runtime's `kete.billing` RPC (core/src/kete/billing.ts):
// `POST /api/rpc/kete.billing/status?directory=…`, and `rpc.kete.billing.changed` / `.notice` events.
// Answers are external input: anything unexpected means "nothing to show" (an older runtime has no such
// RPC). Kept free of the `vscode` module so it can be unit-tested.

import type { Event } from "./events"

export const CHANGED = "rpc.kete.billing.changed"
const NOTICE = "rpc.kete.billing.notice"

export type Status = { readonly plan: string; readonly credits: string; readonly low: boolean; readonly url: string | undefined }
/** `inChat`: the chat shows the same text as the session's error. */
export type Notice = { readonly message: string; readonly url: string | undefined; readonly inChat: boolean }

export function statusUrl(base: string, directory: string) {
  return `${base}/api/rpc/kete.billing/status?directory=${encodeURIComponent(directory)}`
}

export function parseStatus(value: unknown): Status | undefined {
  if (!isRecord(value) || value.available !== true) return undefined
  if (typeof value.plan !== "string" || typeof value.credits !== "string") return undefined
  return { plan: value.plan, credits: value.credits, low: value.low === true, url: page(value.url) }
}

export function parseNotice(event: Event): Notice | undefined {
  if (event.type !== NOTICE || !isRecord(event.data) || typeof event.data.message !== "string") return undefined
  const kind = event.data.kind
  return {
    message: event.data.message.slice(0, 500),
    url: page(event.data.url),
    inChat: kind === "credits-exhausted" || kind === "spend-limit",
  }
}

/** The runtime already checked that the page is on the signed-in platform; never hand the OS another scheme. */
function page(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined
  const url = new URL(value)
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  return url.protocol === "https:" || local ? value : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
