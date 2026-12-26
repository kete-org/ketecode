// What Kete reads from the file and shell tools' calls (the audit log, the stale-write guard), checked against the
// real tools: hand-written results kept passing after upstream v2.5.1 changed the tools' output.
import path from "path"
import fs from "fs/promises"
import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { filesystem } from "@opencode/util/effect/app-node-platform"
import { KeyedMutex } from "@opencode/core/effect/keyed-mutex"
import { KeteAudit } from "@opencode/core/kete/audit"
import { KeteTouchedFiles } from "@opencode/core/kete/touched-files"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { permissionLayer } from "../lib/permission"
import { executeTool, toolIdentity } from "../lib/tool"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Session.node, LocationServiceMap.node, filesystem, Global.node]), [
    Permission.node.replace(permissionLayer({ assert: () => Effect.void })),
    Global.node.replace(tempGlobalLayer),
    offlineModels,
  ]),
)

type Call = (name: string, input: Record<string, unknown>) => Effect.Effect<{ status: string; text: string; settled: unknown }>

/** Runs tool calls in one session of an empty folder, with every built-in plugin loaded. */
const withTools = <A, R>(body: (dir: string, call: Call, sessionID: Session.ID) => Effect.Effect<A, unknown, R>) =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const dir = yield* Effect.promise(() => fs.realpath(tmp.path))
    const location = Location.Ref.make({ directory: AbsolutePath.make(dir) })
    const session = yield* (yield* Session.Service).create({ title: "tool results", location })
    const locations = yield* LocationServiceMap.Service
    return yield* Effect.gen(function* () {
      yield* (yield* Plugin.Service).awaitActivation
      const registry = yield* Tool.Service
      let calls = 0
      const call: Call = (name, input) =>
        executeTool(registry, {
          sessionID: session.id,
          ...toolIdentity,
          call: { type: "tool-call", id: `call-${++calls}`, name, input },
        }).pipe(Effect.map((settled) => ({ status: settled.status, text: JSON.stringify(settled), settled })))
      return yield* body(dir, call, session.id)
    }).pipe(Effect.provide(locations.get(location)), Effect.ensuring(locations.invalidate(location)))
  })

const patch = (...lines: string[]) => ["*** Begin Patch", ...lines, "*** End Patch"].join("\n")

describe("the files a call names", () => {
  test("edit, write and every kind of patch hunk; nothing for other tools or a patch that doesn't parse", () => {
    expect(KeteTouchedFiles.from("edit", { path: "a" })).toEqual([{ path: "a", operation: "edit" }])
    expect(KeteTouchedFiles.from("write", { path: "a" })).toEqual([{ path: "a", operation: "write" }])
    const patchText = patch("*** Add File: new", "+x", "*** Delete File: old", "*** Update File: from", "*** Move to: to", "@@", "-a", "+b")
    expect(KeteTouchedFiles.from("patch", { patchText })).toEqual([
      { path: "new", operation: "add" },
      { path: "old", operation: "delete" },
      { path: "to", operation: "add" },
      { path: "from", operation: "delete" },
    ])
    expect(KeteTouchedFiles.from("patch", { patchText: "nonsense" })).toEqual([])
    expect(KeteTouchedFiles.from("read", { path: "a" })).toEqual([])
  })
})

describe("stale-write guard with the real tools", () => {
  it.live("a session may overwrite what it wrote or patched, until someone else changes it", () =>
    withTools((dir, call) =>
      Effect.gen(function* () {
        const file = path.join(dir, "a.txt")
        const change = (text: string) => Effect.promise(() => fs.writeFile(file, text))
        const write = (content: string) => call("write", { path: "a.txt", content })

        yield* change("theirs\n")
        expect((yield* write("mine\n")).status).toBe("error")
        yield* call("read", { path: "a.txt" })
        expect((yield* write("one\n")).status).toBe("completed")
        expect((yield* write("two\n")).status).toBe("completed")
        const patched = yield* call("patch", { patchText: patch("*** Update File: a.txt", "@@", "-two", "+three") })
        expect(patched.status, patched.text).toBe("completed")
        expect((yield* write("four\n")).status).toBe("completed")

        yield* change("theirs again\n")
        expect((yield* write("five\n")).status).toBe("error")
        expect(yield* Effect.promise(() => fs.readFile(file, "utf8"))).toBe("theirs again\n")
      }),
    ),
  )
})

describe("audit log with the real tools", () => {
  it.live("records each changed file, and a command's exit code", () =>
    withTools((dir, call, sessionID) =>
      Effect.gen(function* () {
        const data = path.join(dir, ".audit")
        const root = { kind: "unattended" as const, policy: { version: 1 as const }, root: { id: sessionID } }
        const deps = {
          writer: KeteAudit.makeWriterState(data, KeyedMutex.makeUnsafe<string>()),
          resolve: { get: () => Effect.succeed(root) },
          stopReason: () => Effect.succeed(undefined),
          interrupt: () => Effect.void,
          stepModels: new Map(),
          shellStarts: new Map(),
        } as unknown as KeteAudit.Deps
        yield* KeteAudit.create(data, sessionID, {
          v: 1, ts: new Date().toISOString(), type: "run", event: "started",
          session_id: sessionID, root_id: sessionID, policy: { version: 1 }, limits: { missing: [] },
        })
        const run = (tool: string, input: Record<string, unknown>) =>
          Effect.gen(function* () {
            const done = yield* call(tool, input)
            expect(done.status, done.text).toBe("completed")
            yield* KeteAudit.onToolAfter(deps, {
              tool, input, sessionID, agent: "build", messageID: "msg_1", id: "call", status: "completed", result: done.settled,
            } as never)
          })
        yield* run("write", { path: "a.txt", content: "one\n" })
        yield* run("edit", { path: "a.txt", oldString: "one", newString: "two" })
        yield* run("patch", { patchText: patch("*** Add File: b.txt", "+x", "*** Delete File: a.txt") })
        yield* run("shell", { command: "exit 3", sandbox: "off" })

        const text = yield* Effect.promise(() => fs.readFile(path.join(data, "audit", `${sessionID}.jsonl`), "utf8"))
        const lines = text.trim().split("\n").map((line) => JSON.parse(line))
        expect(lines.filter((line) => line.type === "file").map((line) => [line.operation, line.path])).toEqual([
          ["write", "a.txt"],
          ["edit", "a.txt"],
          ["add", "b.txt"],
          ["delete", "a.txt"],
        ])
        expect(lines.find((line) => line.type === "command")).toMatchObject({ command: "exit 3", exit: 3, background: false })
      }),
    ),
  )
})
