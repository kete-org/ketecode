// `kete run --format stream-json` (cli/src/kete/run-stream.ts, docs/run-output.md): the real run loop on a fake
// client whose events a test lists.
import { afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import { OpenCode, type EventSubscribeOutput, type SessionMessageInfo } from "@opencode/client/promise"
import { KeteRunStream } from "../../src/kete/run-stream"
import { runNonInteractivePrompt } from "../../src/run/noninteractive"
import { reportRunError } from "../../src/run/run"

type V2Event = EventSubscribeOutput
const tokens = (input: number) => ({ input, output: 2, reasoning: 1, cache: { read: 4, write: 3 } })
let seq = 0
const event = (type: string, data: Record<string, unknown>) =>
  ({ id: `evt_${++seq}`, created: seq, type, durable: { aggregateID: "ses_1", seq, version: 1 }, data: { sessionID: "ses_1", ...data } }) as unknown as V2Event
const at = (id: string) => ({ assistantMessageID: id, ordinal: 0 })
const step = (id: string, cost: number, input: number) => event("session.step.ended", { assistantMessageID: id, finish: "stop", cost, tokens: tokens(input) })

async function lines(turn: V2Event[], options: { stream?: boolean; thinking?: boolean } = {}) {
  const client = OpenCode.make({ baseUrl: "https://kete.test" })
  const values: V2Event[] = [{ id: "evt_connected", type: "server.connected", data: {} } as V2Event]
  let wake: (() => void) | undefined
  const idle = Promise.withResolvers<void>()
  const events = (async function* () {
    while (true) {
      const value = values.shift()
      if (!value) {
        await new Promise<void>((resolve) => (wake = resolve))
        continue
      }
      if (value.type.startsWith("session.execution.")) setTimeout(idle.resolve, 0)
      yield value
    }
  })()
  let prompt = ""
  spyOn(client.event, "subscribe").mockImplementation((() => events) as never)
  spyOn(client.permission, "list").mockImplementation((async () => []) as never)
  spyOn(client.session.form, "list").mockImplementation((async () => []) as never)
  spyOn(client.form, "list").mockImplementation((async () => ({ location: { directory: "/w" }, data: [] })) as never)
  spyOn(client.experimental.session, "wait").mockImplementation((() => idle.promise) as never)
  spyOn(client.message, "list").mockImplementation((async () => ({
    data: [{ id: prompt, type: "user", text: "hi", time: { created: 1 } }] as SessionMessageInfo[],
    cursor: {},
  })) as never)
  spyOn(client.session, "prompt").mockImplementation((async (request: { id: string }) => {
    prompt = request.id
    values.push(event("session.inbox.delivered", { inboxID: prompt }), ...turn)
    wake?.()
    return { id: prompt, time: { created: 1 } }
  }) as never)
  // Nothing runs in the background after the turn, so the run ends with it.
  spyOn(client.experimental.job, "list").mockImplementation((async () => []) as never)
  spyOn(client.session.inbox, "list").mockImplementation((async () => []) as never)
  spyOn(client.session, "active").mockImplementation((async () => ({})) as never)
  return captured(async () => {
    const stream = options.stream === false ? undefined : KeteRunStream.make(() => 1000)
    await runNonInteractivePrompt({
      client,
      sessionID: "ses_1",
      location: { directory: "/w" },
      message: "hi",
      files: [],
      thinking: options.thinking ?? false,
      format: "json",
      stream,
      auto: false,
      standalone: false,
      signal: new AbortController().signal,
      renderTool: async () => {},
      renderToolError: async () => {},
    })
    stream?.finish()
  })
}

async function captured(work: () => Promise<void>) {
  const chunks: string[] = []
  const before = process.exitCode
  const write = spyOn(process.stdout, "write").mockImplementation((chunk) => {
    chunks.push(String(chunk))
    return true
  })
  try {
    await work()
  } finally {
    write.mockRestore()
    process.exitCode = before ?? 0
  }
  return chunks.join("").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
}

afterEach(() => {
  mock.restore()
  process.exitCode = 0
})

const answer = [
  event("session.text.started", at("msg_a")),
  event("session.text.delta", { ...at("msg_a"), delta: "Hel" }),
  event("session.text.delta", { ...at("msg_a"), delta: "lo" }),
  event("session.text.ended", { ...at("msg_a"), text: "Hello" }),
]
const done = event("session.execution.succeeded", {})

describe("kete run --format stream-json", () => {
  test("streams text as it is written, tied to the text line that ends it, then a result", async () => {
    const all = await lines([...answer, step("msg_a", 0.5, 10), done])
    expect(all.map((line) => line.type)).toEqual(["text_delta", "text_delta", "text", "step_finish", "result"])
    // No part id: a text line printed after the session went idle has another one than the live events.
    expect(all[0]).toMatchObject({ sessionID: "ses_1", part: { messageID: "msg_a", type: "text" }, delta: "Hel" })
    expect(all[0].part.id).toBeUndefined()
    expect(all[2].part.messageID).toBe("msg_a")
    expect(all.at(-1)).toEqual({
      type: "result",
      timestamp: 1000,
      sessionID: "ses_1",
      status: "success",
      exitCode: 0,
      text: "Hello",
      steps: 1,
      cost: 0.5,
      tokens: tokens(10),
      durationMs: 0,
    })
  })

  test("the result adds up every step and keeps only the last message's text", async () => {
    const all = await lines([
      event("session.text.ended", { ...at("msg_a"), text: "Looking." }),
      step("msg_a", 0.5, 10),
      event("session.text.ended", { ...at("msg_b"), text: "Done." }),
      step("msg_b", 0.25, 5),
      done,
    ])
    expect(all.at(-1)).toMatchObject({ text: "Done.", steps: 2, cost: 0.75, tokens: { input: 15, output: 4, reasoning: 2, cache: { read: 8, write: 6 } } })
  })

  test("a last message without text has no answer, rather than an earlier remark", async () => {
    const all = await lines([event("session.text.ended", { ...at("msg_a"), text: "Let me check." }), step("msg_a", 0, 1), step("msg_b", 0, 1), done])
    expect(all.at(-1)).toMatchObject({ steps: 2, text: "" })
  })

  test("reasoning streams only with --thinking", async () => {
    const turn = [event("session.reasoning.started", at("msg_a")), event("session.reasoning.delta", { ...at("msg_a"), delta: "hm" }), done]
    expect((await lines(turn)).map((line) => line.type)).toEqual(["result"])
    const shown = await lines(turn, { thinking: true })
    expect(shown[0]).toMatchObject({ type: "reasoning_delta", part: { type: "reasoning", messageID: "msg_a" }, delta: "hm" })
  })

  test("a failed run ends with an error result", async () => {
    const all = await lines([event("session.execution.failed", { error: { type: "provider.auth", message: "bad key" } })])
    expect(all.map((line) => line.type)).toEqual(["error", "result"])
    expect(all[1]).toMatchObject({ status: "error", exitCode: 1, text: "", error: { type: "provider.auth", message: "bad key" } })
  })

  test("a run that fails before a session exists still ends with a result", async () => {
    const all = await captured(async () => {
      const stream = KeteRunStream.make(() => 1000)
      reportRunError({ format: "json", stream }, "no server")
      stream.finish()
    })
    expect(all.map((line) => line.type)).toEqual(["error", "result"])
    expect(all[1]).toMatchObject({ sessionID: "", status: "error", error: { message: "no server" } })
  })

  test("an interrupted run says so", async () => {
    const all = await captured(async () => {
      const stream = KeteRunStream.make(() => 1000)
      stream.interrupt()
      reportRunError({ format: "json", stream }, "the connection closed as the process stopped")
      stream.finish()
    })
    expect(all).toHaveLength(1)
    expect(all[0]).toMatchObject({ type: "result", status: "interrupted", exitCode: 130 })
  })

  test("--format json is unchanged: no deltas, no result", async () => {
    const all = await lines([...answer, step("msg_a", 0.5, 10), done], { stream: false })
    expect(all.map((line) => line.type)).toEqual(["text", "step_finish"])
  })
})
