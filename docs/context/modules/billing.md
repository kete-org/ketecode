---
module: billing
paths: [packages/util/src/kete/billing.ts, packages/schema/src/kete/billing.ts, packages/core/src/kete/billing.ts, packages/cli/src/kete/billing.ts, packages/cli/src/kete/billing-flow.ts, packages/cli/src/kete/org.ts, packages/cli/src/kete/org-flow.ts, packages/tui/src/kete/balance.tsx, packages/kete-vscode/src/billing.ts, packages/kete-jetbrains/src/main/kotlin/ai/ketecode/jetbrains/core/Billing.kt]
verified-at: 792061b7c5
---
## Quick answers
- How does `kete org switch` work? A key belongs to one organization, so it is a browser sign-in to the other one (`cli/src/kete/org-flow.ts` → `AccountFlow.login` with `organization`), then the old key is revoked. A refused or failed switch keeps the current sign-in.
- Where do the plan, balance and entitlements come from? `GET /api/v1/billing` with the account key (`docs/platform/billing-v1.md`), through `KeteBilling.refresh` (`util/src/kete/billing.ts`), cached in `<config>/managed/<org id>/billing.json`. The CLI, `kete login` and the runtime share that file; `kete logout` removes the folder.
- What does a 404 mean? The platform has pricing off: cached as `billing: null`, and nothing about billing is shown.
- How often does the runtime ask? At startup when the copy is over an hour old, then hourly, on `rpc.kete.account.changed`, and at most once a minute while gateway responses come in (plus once a minute after the last, for its cost). Not in offline mode or job mode.
- Is `x-kete-credits-remaining` shown? No. The gateway measures it after holding the request's worst-case cost, so it can be far below the real balance; it only prompts a new read. `/api/v1/billing` leaves holds out.
- When is low balance announced? Below 20% of `allowance_micros`, once per root session (subagents share it); no allowance, no warning, and none when the platform couldn't be read just now. Refusals are announced every time, but once a minute per session.
- What happens on `kete_credits_exhausted` (402)? The message is rewritten with the billing link, and in an interactive root session the retry hook asks in a question form whether to continue on the gateway's `suggested_model`, if this runtime's prices show it costs less. No answer in five minutes is a no. Only a yes calls `switchModel` and retries. Unattended runs, job mode, subagents and managed agents are never asked.
- And `kete_spend_limit_exceeded`? The user is told to contact the organization admin; no model is offered.
- What do the entitlements gate? Nothing: no feature `sdlc.cloud`, `sdlc.local` or `skills.private` names exists in this runtime. They are only cached.

## Purpose
Shows what the user can still spend and what to do when it runs out, in the CLI, TUI, VS Code and JetBrains. It informs; the gateway decides.

## Entry points
- CLI: `kete usage [--format json]`, `kete billing` (`cli/src/kete/billing.ts`, flow `billing-flow.ts`).
- Runtime: plugin and RPC `kete.billing` (method `status`, events `changed` and `notice`), registered in `core/src/plugin/internal.ts` (marked).

## Key files
- `util/src/kete/billing.ts`: lenient schema, client, cache, `billingURL`, `low`, `creditsHeader`, `passEnding`, `usageLines`.
- `core/src/kete/billing.ts`: refresh, `http.response` hook (balance, notices, refusal messages), `retry` hook (the question).
- `schema/src/kete/billing.ts`: the RPC and `warning(event)`, which picks the notices a chat doesn't already show.

## Data flow
Cache or fetch -> plugin state -> `status` and `changed`. Gateway response -> balance or refusal -> `notice` -> TUI toast, `kete run` stderr line, VS Code and JetBrains notification with "Open Billing".

## Data and APIs used
`GET /api/v1/billing`; gateway headers `x-kete-credits-remaining` and `x-kete-error-code`; refusal fields `suggested_model`, `balance_credits`, `topup_url` (in `error`, or `error.details[0].metadata` for Gemini).

## Rules that must not break
- Never switch model without the user's yes; never ask an unattended run.
- Only a page on the signed-in platform's origin is opened or shown as a link (https, or http on loopback): `KeteBilling.billingURL`.
- Unknown, stale, offline or 404 never blocks anything.
- The key never appears in output, errors or the cache.

## Testing
`util/test/kete/billing.test.ts`, `core/test/kete/billing.test.ts`, `cli/test/kete/billing.test.ts`, `cli/test/run/noninteractive.test.ts`, `tui/test/kete/balance.test.tsx`, `kete-vscode/test/billing.test.ts`, JetBrains `core/BillingTest.kt`.

## Changes
Added with pricing milestone 4. Upstream edits are listed in `docs/upstream-patches.md` "Billing".

## Gotchas
- The TUI sidebar's USD balance is separate: it comes from `/api/v1/me` through the gateway provider's integration metadata.
- Plugins run once per folder, so a second open folder can show an older balance until its next read.
- VS Code and JetBrains notice a terminal sign-in or `kete org switch` by the `key_id` in `kete whoami`, and then reload the server; without that it keeps the old organization's key and balance.
- `renews: false` also covers cancelled plans, so the notice says "plan", not "pass".
- With the platform's credit metering off, the 402 is `insufficient_credit` without `x-kete-error-code`; it passes through unchanged.
