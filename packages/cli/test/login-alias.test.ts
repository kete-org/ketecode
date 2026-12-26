import { Brand } from "@opencode/util/kete/brand" // kete_change
import { NodeServices } from "@effect/platform-node"
import { expect, test } from "bun:test"
import { Console, Effect, Option, Stdio } from "effect"
import { Commands, Server } from "../src/commands/commands"
import { Runtime } from "../src/framework/runtime"

// kete_change start: upstream's hidden alias of `auth login` is not kept; `kete login` signs in to the Kete account
test("login is the account sign-in, listed in root help and separate from auth login", async () => {
  const [root, login, auth] = await Promise.all([
    run(["--help"]),
    run(["login", "--help"]),
    run(["auth", "login", "--help"]),
  ])

  expect(root.help).toMatch(/^\s+auth\s/m)
  expect(root.help).toMatch(/^\s+login\s/m)
  expect(login.help).toContain(`${Brand.cliName} login [flags]`)
  expect(login.help).not.toContain("<target>")
  expect(auth.help).toContain(`${Brand.cliName} auth login [flags] [<target>]`)
})

test("auth login parses its target, method, answers and server", async () => {
  const url = "http://127.0.0.1:4096"
  const args = ["openai", "--method", "api", "--answer", "key=value", "--server", url]
  const auth = await run(["auth", "login", ...args])
  const parsed = {
    input: { target: Option.some("openai"), method: Option.some("api"), answer: ["key=value"] },
    server: Option.some(url),
  }

  expect(auth.calls).toEqual([{ command: "auth login", ...parsed }])
})

// kete_change end

async function run(args: ReadonlyArray<string>) {
  const pages: string[] = []
  const calls: Array<{ command: string; input: unknown; server: unknown }> = []
  const capture = (command: string) => async () => ({
    default: (input: unknown) =>
      Effect.gen(function* () {
        calls.push({ command, input, server: yield* Effect.serviceOption(Server).pipe(Effect.map(Option.flatten)) })
      }),
  })
  await Effect.runPromise(
    Runtime.run(
      Commands,
      [
        { spec: Commands.commands.auth.commands.login.spec, load: capture("auth login") },
      ],
      { version: "test" },
    ).pipe(
      Effect.provideService(
        Console.Console,
        Object.assign(Object.create(console), { log: (page: string) => pages.push(page) }),
      ),
      Effect.provide(Stdio.layerTest({ args: Effect.succeed(args) })),
      Effect.provide(NodeServices.layer),
    ),
  )
  return { help: pages.join("\n"), calls }
}
