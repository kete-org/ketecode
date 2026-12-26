import { describe, expect, test } from "bun:test"
import { editorPassword } from "./editor-pairing"

// As packages/kete-vscode/src/chat.ts builds it (its own test checks the same shape).
const pairingUrl = (server: string, password: string) =>
  `${new URL("/connect", server)}#${Buffer.from(JSON.stringify({ username: "opencode", password })).toString("base64url")}`

describe("editorPassword", () => {
  test("reads the password from the link the VS Code extension opens", () => {
    for (const password of ["pw", "s3cr/et+=?", "pässword-日本"])
      expect(editorPassword(new URL(pairingUrl("http://127.0.0.1:49374", password)))).toBe(password)
  })
  test("reads the JetBrains plugin's link, which also carries the host flag", () => {
    const url = new URL(pairingUrl("http://127.0.0.1:49374", "pw"))
    url.search = "?kete-host=jetbrains"
    expect(editorPassword(url)).toBe("pw")
  })
  test("ignores other pages and anything that isn't a pairing payload", () => {
    const encode = (value: string) => Buffer.from(value).toString("base64url")

    for (const link of [
      "/",
      "/connect",
      `/#${encode('{"username":"opencode","password":"pw"}')}`,
      "/connect#not*base64",
      `/connect#${encode("not json")}`,
      `/connect#${encode("null")}`,
      `/connect#${encode('{"username":"someone","password":"pw"}')}`,
      `/connect#${encode('{"username":"opencode","password":5}')}`,
      `/connect#${encode('{"username":"opencode","password":""}')}`,
    ])
      expect(editorPassword(new URL(link, "http://127.0.0.1:49374"))).toBeUndefined()
  })
})
