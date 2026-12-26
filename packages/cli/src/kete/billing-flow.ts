// `kete usage` and `kete billing` over injected I/O (docs/platform/billing-v1.md). The key never
// reaches the output: everything printed comes from the decoded billing response.

export * as BillingFlow from "./billing-flow"

import { Brand } from "@opencode/util/kete/brand"
import { KeteBilling } from "@opencode/util/kete/billing"
import type { AccountFlow } from "./account-flow"
import { CliLogin } from "./cli-login"

const signedOut = `Not signed in. Run \`${Brand.cliName} login\` to sign in to your ${Brand.displayName} account.`

/** The billing details, from the platform or (with a warning) the last copy; throws when there is neither. */
async function current(io: AccountFlow.IO) {
  const outcome = await KeteBilling.refresh({ ...io.account, fetch: io.fetch })
  if (outcome.kind === "signed-out") return undefined
  if (outcome.kind === "ok") {
    if (outcome.unsaved !== undefined) io.warn(`Could not save a copy of the billing details: ${outcome.unsaved}`)
    return { ...outcome, stale: false }
  }
  const reason = outcome.error.message.replace(/\.+$/, "")
  if (!outcome.cached) throw new CliLogin.LoginError(`${reason}.`)
  io.warn(`${reason}. Showing the copy from ${outcome.cached.fetched_at}.`)
  return { platform: outcome.platform, cached: outcome.cached, stale: true }
}

export async function usage(io: AccountFlow.IO, options: { json: boolean }) {
  const found = await current(io)
  if (options.json) {
    if (!found) return io.print(JSON.stringify({ signed_in: false }))
    const billing = found.cached.billing
    return io.print(
      JSON.stringify(
        billing
          ? { signed_in: true, available: true, stale: found.stale, fetched_at: found.cached.fetched_at, billing }
          : { signed_in: true, available: false },
      ),
    )
  }
  if (!found) return io.print(signedOut)
  if (!found.cached.billing) return io.print(`The platform at ${found.platform} doesn't offer plans or usage.`)
  for (const line of KeteBilling.usageLines(found.cached.billing)) io.print(line)
}

/** Prints the billing page's address, then opens it: only ever a page on the signed-in platform. */
export async function open(io: AccountFlow.IO, browser: (url: string) => Promise<void>) {
  const found = await current(io)
  if (!found) return io.print(signedOut)
  if (!found.cached.billing) return io.print(`The platform at ${found.platform} doesn't offer plans or usage.`)
  const url = KeteBilling.billingURL(found.cached.billing.billing_url, found.platform)
  if (!url) throw new CliLogin.LoginError("The platform sent an unexpected billing address, so it was not opened.")
  io.print(`Billing page: ${url}`)
  await browser(url)
}
