import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { KeteError, run, type Event } from "../src/index"

const executable = path.join(import.meta.dir, "fake-kete.mjs")
let root: string
beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "kete-sdk-")))
})
afterAll(() => fs.rm(root, { recursive: true, force: true }))

const collect = async (events: AsyncIterable<Event>) => {
  const all: Record<string, unknown>[] = []
  for await (const event of events) all.push({ ...event })
  return all
}

// The stand-in is a script with a shebang, and Windows can't be asked for SIGINT.
describe.skipIf(process.platform === "win32")("run", () => {
  test("passes options as arguments and the prompt through stdin only", async () => {
    const prompt = `secret "quotes" $(whoami)\n${"x".repeat(300_000)}`
    const [given, result] = await collect(
      run(prompt, {
        executable,
        cwd: root,
        model: "a/b#high",
        title: "--not-a-flag",
        permissionMode: "accept-edits",
        files: ["one", "two"],
        trustProjectConfig: true,
        env: { EXTRA: "yes" },
      }),
    )
    expect(given).toMatchObject({ type: "given", prompt, cwd: root, extra: "yes" })
    expect(given!.args).toEqual([
      "run",
      "--format=stream-json",
      "--model=a/b#high",
      "--title=--not-a-flag",
      "--permission-mode=accept-edits",
      "--file=one",
      "--file=two",
      "--trust-project-config",
    ])
    expect(result!.type).toBe("result")
  })

  test("result() gives the outcome, also after iterating, and a failed run doesn't throw", async () => {
    expect(await run("hi", { executable }).result()).toMatchObject({ status: "success", text: "done", cost: 0.5 })
    const failed = run("fail", { executable })
    await collect(failed)
    expect(await failed.result()).toMatchObject({ status: "error", exitCode: 1 })
  })

  test("without a result line it throws what kete printed", async () => {
    const error = await run("usage", { executable }).result().catch((error) => error)
    expect(error).toBeInstanceOf(KeteError)
    expect(error).toMatchObject({ message: "Unknown agent: nope", exitCode: 2 })
    await expect(run("hi", { executable: path.join(root, "missing") }).result()).rejects.toThrow("Couldn't start")
  })

  test("leaving the loop interrupts the run and waits for it to end", async () => {
    const log = path.join(root, "left")
    for await (const event of run("wait", { executable, env: { LOG: log } })) if (event.type === "text_delta") break
    expect(await fs.readFile(log, "utf8")).toBe("interrupted")
  })

  test("an abort interrupts the run, which still reports its result", async () => {
    const controller = new AbortController()
    const waiting = run("wait", { executable, env: { LOG: path.join(root, "aborted") }, signal: controller.signal })
    for await (const event of waiting) if (event.type === "text_delta") controller.abort()
    expect(await waiting.result()).toMatchObject({ status: "interrupted", exitCode: 130 })
    await expect(run("hi", { executable, signal: controller.signal }).result()).rejects.toThrow()
  })
})
