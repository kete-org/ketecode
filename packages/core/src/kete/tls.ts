// A TLS certificate whose issuer this computer doesn't trust: usually a company proxy that re-signs traffic with its own
// CA. Retrying can't help, so the call fails at once and says how to trust that CA (docs/network.md).

export * as KeteTls from "./tls.js"

import type { AIError } from "@opencode/ai/effect"

const UNTRUSTED =
  /\b(UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT(?:_LOCALLY)?|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_UNTRUSTED)\b/

/** What to tell the user, or undefined for any other failure. An answered request's text is the provider's, not TLS's. */
export function untrusted(error: AIError): string | undefined {
  const reason = error.reason
  if (reason.http !== undefined) return undefined
  // Some transports give the code only in the message.
  const code = UNTRUSTED.exec(`${"code" in reason ? reason.code : ""} ${reason.message}`)?.[1]
  if (code === undefined) return undefined
  const host = "url" in reason && reason.url !== undefined ? URL.parse(reason.url)?.hostname : undefined
  return `The certificate of ${host || "the provider"} isn't trusted (${code}). If your network inspects HTTPS traffic, set NODE_EXTRA_CA_CERTS to your company's CA file (PEM) and restart Kete Code.`
}
