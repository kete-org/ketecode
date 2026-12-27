import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { KeteAccount } from "@opencode/util/kete/account"
import { KeteBilling } from "@opencode/util/kete/billing"
import { BillingFlow } from "../../src/kete/billing-flow"

const key = "kete_test_CLIBILLING0123456789"
const org = "573b7e15-80c5-4db4-9e43-a8841b97f055"
const platform = "https://kete.example"

const billing = {
  organization: { id: org, name: "Kete Labs" },
  plan: { slug: "free", name: "Free", status: "free", period_end: null, cancel_at_period_end: false, renews: false },
  balance_micros: 1_000_000,
  allowance_micros: 0,
  allowance_remaining_micros: 0,
  buckets: null,
  cloud_hours: null,
  entitlements: {},
  billing_url: `${platform}/billing`,
}

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task()
})

async function io(reply: () => Response, signedIn = true) {
  const root = await mkdtemp(path.join(os.tmpdir(), "kete-cli-billing-"))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const account = { config: path.join(root, "config"), data: path.join(root, "data"), native: undefined }
  if (signedIn)
    await KeteAccount.save(
      account,
      { platform_url: platform, gateway_url: "https://gateway.example", organization: { id: org, name: "Kete Labs" }, key_id: "k1", device_name: "test" },
      key,
    )
  const output: string[] = []
  const opened: string[] = []
  const state = { reply }
  return {
    output,
    opened,
    state,
    open: async (url: string) => void opened.push(url),
    io: {
      print: (line: string) => void output.push(line),
      warn: (line: string) => void output.push(`Warning: ${line}`),
      account,
      environment: {},
      fetch: async () => state.reply(),
      reload: async () => false,
    },
  }
}

const missing = () => Response.json({ error: { code: "not_found", message: "Not found" } }, { status: 404 })
const broken = () => Response.json({ error: { code: "internal", message: "boom" } }, { status: 500 })

describe("kete usage", () => {
  test("prints the plan and balance", async () => {
    const session = await io(() => Response.json(billing))
    await BillingFlow.usage(session.io, { json: false })
    expect(session.output).toContain("Balance:      100 credits")
  })

  test("still answers, with a warning, when the copy can't be saved", async () => {
    const session = await io(() => Response.json(billing))
    await mkdir(KeteBilling.file(session.io.account.config, org), { recursive: true })
    await BillingFlow.usage(session.io, { json: false })
    expect(session.output).toContain("Balance:      100 credits")
    expect(session.output.filter((line) => line.startsWith("Warning:"))).toHaveLength(1)
  })

  test("--format json prints one object without the key", async () => {
    const session = await io(() => Response.json(billing))
    await BillingFlow.usage(session.io, { json: true })
    expect(session.output).toHaveLength(1)
    expect(JSON.parse(session.output[0]!)).toMatchObject({ signed_in: true, available: true, stale: false, billing: { balance_micros: 1_000_000 } })
    expect(session.output[0]).not.toContain(key)
  })

  test("signed out", async () => {
    const session = await io(() => Response.json(billing), false)
    await BillingFlow.usage(session.io, { json: false })
    expect(session.output).toEqual(["Not signed in. Run `kete login` to sign in to your Kete Code account."])
    await BillingFlow.usage(session.io, { json: true })
    expect(JSON.parse(session.output[1]!)).toEqual({ signed_in: false })
  })

  test("a platform without pricing says there is nothing to show", async () => {
    const session = await io(missing)
    await BillingFlow.usage(session.io, { json: false })
    expect(session.output).toEqual(["The platform at https://kete.example doesn't offer plans or usage."])
    await BillingFlow.usage(session.io, { json: true })
    expect(JSON.parse(session.output[1]!)).toEqual({ signed_in: true, available: false })
  })

  test("falls back to the last copy with a warning, and fails without one", async () => {
    const session = await io(broken)
    await expect(BillingFlow.usage(session.io, { json: false })).rejects.toThrow("The platform could not answer: boom")
    session.state.reply = () => Response.json(billing)
    await BillingFlow.usage(session.io, { json: false })
    session.output.splice(0)
    session.state.reply = broken
    await BillingFlow.usage(session.io, { json: false })
    expect(session.output[0]).toStartWith("Warning: The platform could not answer: boom. Showing the copy from ")
    expect(session.output).toContain("Balance:      100 credits")
  })
})

describe("kete billing", () => {
  test("prints the billing page, then opens it", async () => {
    const session = await io(() => Response.json(billing))
    await BillingFlow.open(session.io, session.open)
    expect(session.output).toEqual(["Billing page: https://kete.example/billing"])
    expect(session.opened).toEqual(["https://kete.example/billing"])
  })

  test("neither prints nor opens an address on another origin", async () => {
    const session = await io(() => Response.json({ ...billing, billing_url: "https://evil.example/billing" }))
    await expect(BillingFlow.open(session.io, session.open)).rejects.toThrow("The platform sent an unexpected billing address")
    expect(session.output).toEqual([])
    expect(session.opened).toEqual([])
  })

  test("signed out or without pricing, nothing opens", async () => {
    const signedOut = await io(missing, false)
    await BillingFlow.open(signedOut.io, signedOut.open)
    const hidden = await io(missing)
    await BillingFlow.open(hidden.io, hidden.open)
    expect([...signedOut.opened, ...hidden.opened]).toEqual([])
  })
})
