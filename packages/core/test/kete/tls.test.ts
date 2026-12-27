import { describe, expect, test } from "bun:test"
import { AIError, HttpContext, TransportError, UnknownProviderError } from "@opencode/ai/effect"
import { ModelRetry } from "@opencode/core/model-retry"
import { toSessionError } from "@opencode/core/session/to-session-error"
import { Effect } from "effect"
import { it } from "../lib/effect"

const transport = (message: string, code?: string) =>
  new AIError({
    reason: new TransportError({ message, transport: "http", operation: "request", url: "https://api.example.com/v1", ...(code ? { code } : {}) }),
  })
const leaf = "UNABLE_TO_VERIFY_LEAF_SIGNATURE"

describe("a certificate from an unknown issuer", () => {
  for (const [name, error] of [
    ["with a code", transport("unable to verify the first certificate", leaf)],
    ["with the code in the message", new AIError({ reason: new UnknownProviderError({ message: `${leaf}: unable to verify the first certificate` }) })],
  ] as const) {
    it.effect(`${name}: isn't retried`, () =>
      Effect.gen(function* () {
        let calls = 0
        yield* ModelRetry.retry(Effect.suspend(() => (calls++, Effect.fail(error)))).pipe(Effect.flip)
        expect(calls).toBe(1)
      }),
    )
    test(`${name}: the error says how to trust the issuer`, () => {
      const message = toSessionError(error).message
      expect(message).toContain("NODE_EXTRA_CA_CERTS")
      expect(message).toContain(leaf)
    })
  }

  test("names the host when it is known", () => {
    expect(toSessionError(transport("self signed", "SELF_SIGNED_CERT_IN_CHAIN")).message).toStartWith("The certificate of api.example.com isn't trusted")
  })

  test("other failures keep their text: a wrong host name, or a provider's own words", () => {
    expect(toSessionError(transport("wrong host", "ERR_TLS_CERT_ALTNAME_INVALID")).message).toBe("wrong host")
    const answered = new AIError({
      reason: new UnknownProviderError({ message: `tool said ${leaf}`, http: new HttpContext({ url: "https://api.example.com", status: 400, headers: {} }) }),
    })
    expect(toSessionError(answered).message).toBe(`tool said ${leaf}`)
  })
})
