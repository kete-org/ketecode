import { describe, expect } from "bun:test"
import fs from "fs/promises"
import { Brand } from "@opencode/util/kete/brand"
import path from "path"
import { DateTime, Effect, Layer } from "effect"
import { LanguageModel } from "@opencode/ai/effect"
import { ChatCompletions } from "@opencode/ai/apis"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Automation } from "@opencode/core/automation"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("Review complete", "review") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(LayerNode.group([Session.node, Automation.node, LocationServiceMap.node]), [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      LayerNodePlatform.aiClient.replace(llmLayer),
      SessionRunnerModel.node.replace(
        Layer.succeed(SessionRunnerModel.Service, {
        select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
          resolve: (session) =>
            Effect.succeed(
              SessionRunnerModel.resolved(
                LanguageModel.make({ id: session.model?.id ?? "parent", provider: "test", api: ChatCompletions.with({ baseURL: "https://api.test/v1", metadataKey: "openai" }) }),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                },
              ),
            ),
        }),
      ),
    ]),
  ),
)

const parentModel = Model.Ref.make({ id: Model.ID.make("parent"), providerID: Provider.ID.make("test") })

// `/loop` (core/src/kete/loop.ts, docs/loop.md) with the real session and automation services and a fake model.
const start = (automations = true) =>
  Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    yield* Effect.promise(async () => {
      await fs.mkdir(path.join(tmp.path, ".git"), { recursive: true })
      await Bun.write(path.join(tmp.path, Brand.projectDirectory, "kete.json"), JSON.stringify({ automations }))
    })
    const sessions = yield* Session.Service
    const engine = yield* Automation.Service
    const create = () =>
      sessions.create({ location: { directory: AbsolutePath.make(tmp.path) }, title: "Session", agent: Agent.ID.make("build"), model: parentModel })
    const session = yield* create()
    const loop = (text: string, sessionID = session.id) => sessions.command({ sessionID, command: "loop", text })
    const prompts = Effect.gen(function* () {
      return (yield* sessions.context(session.id)).flatMap((message) => (message.type === "user" ? [message.text] : []))
    })
    return { session, create, loop, prompts, list: engine.list({ sessionID: session.id }) }
  })

const refusal = (effect: Effect.Effect<unknown, { readonly message: string }>) => Effect.flip(effect).pipe(Effect.map((error) => error.message))

describe("/loop", () => {
  it.live("runs the task now and repeats it for a day", () =>
    Effect.gen(function* () {
      const { loop, list, prompts } = yield* start()
      yield* loop("5m check the build")
      const [row] = yield* list
      expect(row).toMatchObject({ name: "/loop", status: "active", trigger: { type: "every", every: "5 minutes" }, action: { type: "prompt", prompt: "check the build" } })
      expect(DateTime.toEpochMillis(row!.expires!) - DateTime.toEpochMillis(row!.time.created)).toBe(24 * 60 * 60 * 1000)
      let text = yield* prompts
      for (let attempt = 0; attempt < 200 && text.length === 0; attempt++) {
        yield* Effect.sleep("20 millis")
        text = yield* prompts
      }
      expect(text[0]).toContain("check the build")
      expect(text[0]).toContain("every 5 minutes")
    }),
  )

  it.live("reads the interval in its usual spellings, and repeats every 10 minutes without one", () =>
    Effect.gen(function* () {
      for (const [text, every, task] of [
        ["2h run the tests", "2 hours", "run the tests"],
        ["1 hour run the tests", "1 hour", "run the tests"],
        ["every 90 min look", "90 minutes", "look"],
        ["check 5m of logs", "10 minutes", "check 5m of logs"],
        ["3 tests fail, fix them", "10 minutes", "3 tests fail, fix them"],
        ["5marbles roll", "10 minutes", "5marbles roll"],
      ] as const) {
        const { loop, list } = yield* start()
        yield* loop(text)
        expect((yield* list)[0]).toMatchObject({ trigger: { every }, action: { prompt: task } })
      }
    }),
  )

  it.live("refuses what it can't repeat, and leaves nothing behind", () =>
    Effect.gen(function* () {
      const { loop, list, prompts } = yield* start()
      expect(yield* refusal(loop(""))).toContain("/loop 10m")
      expect(yield* refusal(loop("10m"))).toContain("/loop 10m")
      expect(yield* refusal(loop("0m x"))).toContain("1 minute")
      expect(yield* refusal(loop("30s x"))).toContain("1 minute")
      expect(yield* refusal(loop("2d x"))).toContain("/automation")
      expect(yield* refusal(loop("24h x"))).toContain("/automation")
      expect(yield* refusal(loop("10m /commit"))).toContain("command")
      for (const text of ["every hour check", "1.5h check", "1h30m check", "every 2 weeks check", "2 weeks check"])
        expect(yield* refusal(loop(text))).toContain("interval")
      expect(yield* list).toEqual([])
      expect(yield* prompts).toEqual([])
    }),
  )

  it.live("stop ends this session's loops only", () =>
    Effect.gen(function* () {
      const { create, loop, list } = yield* start()
      const other = yield* create()
      const engine = yield* Automation.Service
      yield* loop("10m one")
      yield* loop("20m two")
      yield* loop("10m theirs", other.id)
      yield* engine.create({ sessionID: other.id, name: "report", trigger: { type: "every", every: "1 hour" }, action: { type: "prompt", prompt: "x" } })
      yield* loop("stop")
      expect(yield* list).toEqual([])
      expect((yield* engine.list({ sessionID: other.id })).map((row) => row.name).toSorted()).toEqual(["/loop", "report"])
      expect(yield* refusal(loop("stop"))).toContain("No loop")
    }),
  )

  it.live("says how to turn automations on when they are off", () =>
    Effect.gen(function* () {
      const { loop, list } = yield* start(false)
      expect(yield* refusal(loop("10m x"))).toContain('"automations": true')
      expect(yield* list.pipe(Effect.flip)).toBeInstanceOf(Automation.DisabledError)
    }),
  )
})
