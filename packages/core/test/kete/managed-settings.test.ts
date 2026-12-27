// The administrator's settings: nothing a user or project writes overrides them, and a file that can't be used stops the
// load instead of being skipped (docs/managed-settings.md).
import path from "path"
import fs from "fs/promises"
import { describe, expect, test } from "bun:test"
import { Cause, Duration, Effect, Exit, Fiber, Layer, Stream } from "effect"
import { Bus } from "@opencode/core/bus"
import { Config } from "@opencode/core/config"
import { Credential } from "@opencode/core/credential"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { KeteManagedSettings } from "@opencode/core/kete/managed-settings"
import { KeteSandbox } from "@opencode/core/kete/sandbox"
import { Location } from "@opencode/core/location"
import { ManagedPolicy } from "@opencode/core/managed-policy"
import { AbsolutePath } from "@opencode/core/schema"
import { Document, Event } from "@opencode/schema/config"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { location } from "../fixture/location"
import { withTempDir } from "../fixture/tmpdir"
import { it } from "../lib/effect"

const deny = (resource: string) => ({ action: "tool.use", resource, effect: "deny" })
const allow = (resource: string) => ({ action: "tool.use", resource, effect: "allow" })

/** Writes the three files and loads them; `managed` may be raw text. */
const load = <A, E>(
  root: string,
  files: { managed: unknown; user?: unknown; project?: unknown },
  body: (managedFile: string) => Effect.Effect<A, E, Config.Service | Bus.Service | import("effect").Scope.Scope>,
) =>
  Effect.gen(function* () {
    const directories = { managed: path.join(root, "managed"), user: path.join(root, "user"), project: path.join(root, "project") }
    yield* Effect.promise(async () => {
      for (const [name, directory] of Object.entries(directories)) {
        await fs.mkdir(directory, { recursive: true })
        const value = files[name as keyof typeof directories]
        if (value !== undefined) await fs.writeFile(path.join(directory, "kete.json"), typeof value === "string" ? value : JSON.stringify(value))
      }
    })
    return yield* body(path.join(directories.managed, "kete.json")).pipe(
      Effect.scoped,
      Effect.provide(
        AppNodeBuilder.build(LayerNode.group([Config.node, Bus.node]), [
          Config.node.replace(Config.configured({ system: directories.managed, debounce: Duration.millis(5) })),
          Location.node.replace(
            Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directories.project) }))),
          ),
          Global.node.replace(Global.layerWith({ config: directories.user, home: path.join(root, "home") })),
          Credential.node.replace(Layer.mock(Credential.Service)({ list: () => Effect.succeed([]), all: () => Effect.succeed([]) })),
        ]),
      ),
    )
  })

const decision = (resource: string) =>
  Effect.gen(function* () {
    const entries = yield* (yield* Config.Service).entries()
    return ManagedPolicy.decision(ManagedPolicy.statements(entries), "tool.use", resource)
  })

describe("managed settings", () => {
  it.live("win over the user's and the project's, for policies and for settings", () =>
    withTempDir((tmp) =>
      load(
        tmp.path,
        {
          managed: { policies: [deny("shell:*")], share: "disabled" },
          user: { policies: [allow("*"), deny("edit:*")], share: "auto" },
          project: { policies: [allow("shell:*")], share: "auto" },
        },
        () =>
          Effect.gen(function* () {
            expect(yield* decision("shell:ls")).toBe("deny")
            // A user's own restriction still counts where the administrator says nothing.
            expect(yield* decision("edit:a.ts")).toBe("deny")
            expect(Config.latest(yield* (yield* Config.Service).entries(), "share")).toBe("disabled")
          }),
      ),
    ),
  )

  it.live("can require the sandbox, whatever the user and KETE_SANDBOX say", () =>
    withTempDir((tmp) =>
      load(
        tmp.path,
        {
          managed: { kete: { sandbox: { mode: "required", allowWrite: ["/srv"] } } },
          user: { kete: { sandbox: { mode: "off", allowWrite: ["/"], allowRead: ["~/.ssh"] } } },
        },
        () =>
          Effect.gen(function* () {
            const entries = yield* (yield* Config.Service).entries()
            // A user may point KETE_CONFIG_DIR at the managed directory, or above it.
            for (const directory of ["user", "managed", "."]) {
              const settings = KeteSandbox.settingsFrom(entries, path.join(tmp.path, directory), { OPENCODE_SANDBOX: "off" })
              expect(settings).toMatchObject({ mode: "required", modeSource: "administrator's settings", allowWrite: ["/srv"], allowRead: [] })
            }
          }),
      ),
    ),
  )

  for (const [name, managed, reason] of [
    ["isn't JSON", '{ "policies": [', "isn't valid JSON"],
    ["isn't an object", "[]", "root is not an object"],
    ["has a policy with a typo", { policies: [{ ...deny("shell:*"), effect: "denied" }] }, "policies"],
    ["takes a value from the environment", { policies: [deny("shell:*")], username: "{env:NAME}" }, "can't be used here"],
    ["has a restriction Kete Code can't apply", { provider: { openai: { whitelist: ["gpt-5"] } } }, "provider"],
  ] as const)
    it.live(`a file that ${name} stops the start and names the file`, () =>
      withTempDir((tmp) =>
        Effect.gen(function* () {
          const exit = yield* load(tmp.path, { managed }, () => decision("shell:ls")).pipe(Effect.exit)
          expect(Exit.isFailure(exit)).toBe(true)
          const message = Exit.isFailure(exit) ? Cause.pretty(exit.cause) : ""
          expect(message).toContain(path.join(tmp.path, "managed", "kete.json"))
          expect(message).toContain(reason)
        }),
      ),
    )

  // Root and Windows ignore the mode bits.
  ;(process.platform === "win32" || process.getuid?.() === 0 ? it.live.skip : it.live)("a file that can't be read stops the start", () =>
    withTempDir((tmp) =>
      Effect.gen(function* () {
        const directory = path.join(tmp.path, "managed")
        const file = path.join(directory, "kete.json")
        yield* Effect.promise(async () => {
          await fs.mkdir(directory, { recursive: true })
          await fs.writeFile(file, JSON.stringify({ policies: [deny("shell:*")] }))
          await fs.chmod(file, 0o000)
        })
        const exit = yield* load(tmp.path, { managed: undefined }, () => decision("shell:ls")).pipe(Effect.exit)
        expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "").toContain("it can't be read")
      }),
    ),
  )

  it.live("a device management profile is held to the same rule", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const plist = AbsolutePath.make("/Library/Managed Preferences/ai.ketecode.managed.plist")
      const sources = { preferences: plist, direct: [], project: [], claude: [], agents: [] }
      const check = (settings: unknown) =>
        KeteManagedSettings.verify(fs, sources, new Map([[plist, JSON.stringify(settings)]]), [
          new Document({ type: "document", path: plist, info: {} }),
        ]).pipe(Effect.exit, Effect.map(Exit.isSuccess))
      expect(yield* check({ policies: [deny("shell:*")] })).toBe(true)
      expect(yield* check({ policies: [{ ...deny("shell:*"), effect: "denied" }] })).toBe(false)
    }).pipe(Effect.provide(AppNodeBuilder.build(FSUtil.node))),
  )

  it.live("a file broken while running leaves the loaded settings in force", () =>
    withTempDir((tmp) =>
      load(tmp.path, { managed: { policies: [deny("shell:*")] } }, (file) =>
        Effect.gen(function* () {
          const bus = yield* Bus.Service
          const user = path.join(tmp.path, "user", "kete.json")
          const announced = (change: () => Promise<void>) =>
            Effect.gen(function* () {
              const updated = yield* bus
                .subscribe(Event.Updated)
                .pipe(Stream.take(1), Stream.runCollect, Effect.timeoutOption("2 seconds"), Effect.forkScoped({ startImmediately: true }))
              yield* Effect.promise(change)
              return (yield* Fiber.join(updated))._tag === "Some"
            })
          // Control: changes are noticed.
          expect(yield* announced(() => fs.writeFile(user, JSON.stringify({ shell: "sh" })))).toBe(true)
          expect(
            yield* announced(async () => {
              await fs.writeFile(file, "{")
              await fs.writeFile(user, JSON.stringify({ shell: "zsh" }))
            }),
          ).toBe(false)
          expect(yield* decision("shell:ls")).toBe("deny")
        }),
      ),
    ),
  )

  test("a setting Kete Code doesn't know is allowed, so one file serves several versions", () => {
    expect(KeteManagedSettings.problem(JSON.stringify({ policies: [deny("shell:*")], somethingNew: true }))).toBeUndefined()
  })
})
