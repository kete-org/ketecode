import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { KeteAccount } from "@opencode/util/kete/account"
import { OrgFlow } from "../../src/kete/org-flow"

const oldKey = "kete_test_ORGOLD0123456789"
const newKey = "kete_test_ORGNEW0123456789"
const platform = "https://kete.example"
const home = { id: "573b7e15-80c5-4db4-9e43-a8841b97f055", name: "Olu's workspace", personal: true, role: "Owner", current: true }
const acme = { id: "0b9ad07e-3a5e-4d29-8a3f-0e8f7f4f7a11", name: "Acme", personal: false, role: "Developer", current: false }

const cleanup: Array<() => unknown> = []
afterEach(async () => {
  for (const task of cleanup.splice(0).reverse()) await task()
})

async function session(options: { deny?: boolean; expired?: boolean; organizations?: unknown[]; status?: number; signsInTo?: typeof acme; signedIn?: boolean } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "kete-cli-org-"))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const account = { config: path.join(root, "config"), data: path.join(root, "data"), native: undefined }
  if (options.signedIn !== false)
    await KeteAccount.save(
      account,
      { platform_url: platform, gateway_url: "https://gateway.example", organization: { id: home.id, name: home.name }, key_id: "old", device_name: "test" },
      oldKey,
    )
  const output: string[] = []
  const opened: URL[] = []
  const revoked: string[] = []
  const signsInTo = options.signsInTo ?? acme
  return {
    account,
    output,
    opened,
    revoked,
    input: {
      ssh: false,
      timeout: 5_000,
      // Plays the browser: approves, and the platform redirects to the loopback callback.
      open: async (raw: string) => {
        const url = new URL(raw)
        opened.push(url)
        void fetch(`http://127.0.0.1:${url.searchParams.get("port")}/callback?${options.deny ? "error=access_denied" : "code=c"}&state=${url.searchParams.get("state")}`)
      },
    },
    io: {
      print: (line: string) => void output.push(line),
      warn: (line: string) => void output.push(`Warning: ${line}`),
      account,
      environment: { OPENCODE_PLATFORM_URL: "https://other.example" },
      reload: async () => false,
      fetch: async (url: string, init: RequestInit) => {
        const authorization = new Headers(init.headers).get("authorization") ?? ""
        if (!url.startsWith(platform)) throw new Error(`unexpected host ${url}`)
        if (url.endsWith("/api/v1/organizations"))
          return options.status ? new Response(null, { status: options.status }) : Response.json({ organizations: options.organizations ?? [home, acme] })
        if (url.endsWith("/cli/token") && options.expired)
          return Response.json({ error: { code: "expired", message: "Expired" } }, { status: 400 })
        if (url.endsWith("/cli/token"))
          return Response.json({ api_key: newKey, key_id: "new", organization: { id: signsInTo.id, name: signsInTo.name }, gateway_url: "https://gateway.example" })
        if (url.endsWith("/cli/logout")) {
          revoked.push(authorization.replace("Bearer ", ""))
          return new Response(null, { status: 204 })
        }
        return new Response(null, { status: 404 })
      },
    },
  }
}

describe("kete org list", () => {
  test("marks the current organization, and never prints the key", async () => {
    const s = await session()
    await OrgFlow.list(s.io, { json: false })
    expect(s.output).toEqual([`* Olu's workspace (personal) ${home.id}`, `  Acme (Developer) ${acme.id}`])
    await OrgFlow.list(s.io, { json: true })
    expect(JSON.parse(s.output[2]!)).toEqual({ signed_in: true, organizations: [home, acme] })
    expect(s.output.join()).not.toContain(oldKey)
  })

  test("signed out, or a platform without the route", async () => {
    const out = await session({ signedIn: false })
    await OrgFlow.list(out.io, { json: false })
    expect(out.output[0]).toStartWith("Not signed in.")
    const old = await session({ status: 404 })
    await expect(OrgFlow.list(old.io, { json: false })).rejects.toThrow("can't list organizations yet")
  })
})

describe("kete org switch", () => {
  test("signs in to the named organization on the same platform, then revokes the old key", async () => {
    const s = await session()
    await OrgFlow.change(s.io, "acme", s.input)
    expect(s.opened[0]!.origin).toBe(platform)
    expect(s.opened[0]!.searchParams.get("organization")).toBe(acme.id)
    expect((await KeteAccount.read(s.account))?.organization).toEqual({ id: acme.id, name: "Acme" })
    expect(s.revoked).toEqual([oldKey])
    expect(s.output.join()).not.toContain(newKey)
  })

  test("keeps the current sign-in when the platform answers with another organization", async () => {
    const s = await session({ signsInTo: { ...home } })
    await expect(OrgFlow.change(s.io, acme.id, s.input)).rejects.toThrow("signed in to another organization instead of Acme")
    expect((await KeteAccount.read(s.account))?.key_id).toBe("old")
    expect(s.revoked).toEqual([newKey])
  })

  test("over SSH, and when it fails, names the command that keeps the chosen organization", async () => {
    const again = `kete org switch ${acme.id}`
    const s = await session()
    await OrgFlow.change(s.io, "acme", { ...s.input, ssh: true })
    expect(s.output.find((line) => line.includes("SSH session"))).toContain(`\`${again} --port <port>\``)
    const silent = async () => {}
    const failures = [
      { s: await session({ deny: true }), input: {} },
      { s: await session({ expired: true }), input: {} },
      { s: await session(), input: { timeout: 30, open: silent } },
    ]
    for (const item of failures) {
      const error = await OrgFlow.change(item.s.io, "acme", { ...item.s.input, ...item.input }).then(
        () => undefined,
        (cause: Error) => cause,
      )
      expect(error?.message).toContain(`\`${again}\``)
      expect(error?.message).not.toContain("kete login")
      expect((await KeteAccount.read(item.s.account))?.key_id).toBe("old")
    }
  })

  test("refuses an unknown or ambiguous name, and does nothing for the current one", async () => {
    const s = await session({ organizations: [home, acme, { ...acme, id: "5c1d3c8e-0f0e-4a55-9d0b-3b6f4f3e2d10" }] })
    await expect(OrgFlow.change(s.io, "nope", s.input)).rejects.toThrow("You don't belong to an organization called nope")
    await expect(OrgFlow.change(s.io, "Acme", s.input)).rejects.toThrow("2 of your organizations are called Acme")
    await OrgFlow.change(s.io, "olu's workspace", s.input)
    expect(s.output).toEqual(["You are already signed in to Olu's workspace."])
    expect(s.opened).toEqual([])
  })
})
