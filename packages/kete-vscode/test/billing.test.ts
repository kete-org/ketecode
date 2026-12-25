import { describe, expect, test } from "bun:test"
import * as Billing from "../src/billing"
import { statusBar } from "../src/status"

const url = "https://platform.example/billing"
const status = { available: true, plan: "Pro", credits: "1,234.56", low: false, url }
const running = { state: "running" as const, url: "u" }
const signedIn = {
  signedIn: true as const,
  organization: "Acme",
  platformURL: "https://platform.example",
  gatewayURL: "https://gateway.example",
  storage: "macOS Keychain",
  handConfigured: [],
}

describe("billing status", () => {
  test("reads the runtime's answer", () => {
    expect(Billing.parseStatus(status)).toEqual({ plan: "Pro", credits: "1,234.56", low: false, url })
    expect(Billing.statusUrl("http://127.0.0.1:1", "/a b")).toBe("http://127.0.0.1:1/api/rpc/kete.billing/status?directory=%2Fa%20b")
  })

  test("nothing to show, or anything unexpected, is undefined", () => {
    for (const value of [{ available: false }, undefined, null, [], { available: true }, { ...status, credits: 3 }])
      expect(Billing.parseStatus(value)).toBeUndefined()
  })

  test("only an https page, or http on this machine, can be opened", () => {
    const parsed = (value: unknown) => Billing.parseStatus({ ...status, url: value })?.url
    expect(parsed("http://127.0.0.1:3000/billing")).toBe("http://127.0.0.1:3000/billing")
    expect(parsed("http://localhost:3000/billing")).toBe("http://localhost:3000/billing")
    for (const bad of ["http://platform.example/billing", "vscode://x/y", "file:///etc/passwd", "nope", 1, undefined])
      expect(parsed(bad)).toBeUndefined()
  })
})

describe("billing notices", () => {
  const event = (data: unknown, type = "rpc.kete.billing.notice") => Billing.parseNotice({ type, data })

  test("carry the message, the link and whether the chat already shows it", () => {
    expect(event({ sessionID: "s", kind: "low-balance", message: "Low", url })).toEqual({ message: "Low", url, inChat: false })
    expect(event({ sessionID: "s", kind: "credits-exhausted", message: "Out", url })).toEqual({ message: "Out", url, inChat: true })
    expect(event({ sessionID: "s", kind: "spend-limit", message: "Ask your admin" })).toEqual({ message: "Ask your admin", url: undefined, inChat: true })
  })

  test("other events and malformed ones are ignored", () => {
    expect(event({ message: "Low", kind: "low-balance" }, "session.status")).toBeUndefined()
    expect(event({ kind: "low-balance" })).toBeUndefined()
    expect(event("x")).toBeUndefined()
  })
})

describe("status bar balance", () => {
  test("shows the balance next to the organization, and marks a low one", () => {
    const bar = statusBar(running, signedIn, 0, "default", Billing.parseStatus(status))
    expect(bar.text).toBe("$(check) $(kete-mark) Kete · Acme · 1,234.56 credits")
    expect(bar.tooltip).toContain("Balance: 1,234.56 credits (Pro plan)")
    const low = statusBar(running, signedIn, 0, "default", Billing.parseStatus({ ...status, credits: "3", low: true }))
    expect(low.text).toBe("$(check) $(kete-mark) Kete · Acme · $(warning) 3 credits")
    expect(low.tooltip).toContain("Balance: 3 credits (Pro plan), running low")
  })

  test("signed out shows no balance", () => {
    expect(statusBar(running, { signedIn: false, handConfigured: [] }, 0, "default", Billing.parseStatus(status)).text).not.toContain("credits")
  })
})
