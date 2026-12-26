// The link the editors open the chat with: `/connect#<base64url {"username":"opencode","password"}>`
// (packages/kete-vscode/src/chat.ts, packages/kete-jetbrains core/Runtime.kt). The fragment never
// reaches the server. OpenCode v2.5 dropped these links for one-time codes, so the web UI reads them
// here, and only inside an editor (./vscode-host.tsx).

import { Option, Schema } from "effect"

const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ username: Schema.Literal("opencode"), password: Schema.NonEmptyString })),
)

/** The server password in an editor's pairing link; undefined for any other page. */
export function editorPassword(url: Pick<URL, "pathname" | "hash">): string | undefined {
  const encoded = url.hash.slice(1)

  if (url.pathname !== "/connect" || !/^[A-Za-z0-9_-]+$/.test(encoded) || encoded.length % 4 === 1) return undefined
  const binary = atob(encoded.replaceAll("-", "+").replaceAll("_", "/"))
  const text = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))

  return Option.getOrUndefined(decode(text))?.password
}
