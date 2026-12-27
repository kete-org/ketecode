// Both SDKs against the real CLI and a local stand-in for a model, so the documented output can't drift from them.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { run } from "../src/index"

const cli = path.resolve(import.meta.dir, "../../cli")
let root: string
let executable: string
let env: Record<string, string>
let prompts: string[] = []
let model: Bun.Server<undefined>

beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "kete-sdk-real-")))
  await fs.mkdir(path.join(root, "project"))
  executable = path.join(root, "kete")
  await fs.writeFile(executable, `#!/bin/sh\nexec "${process.execPath}" "${cli}/src/index.ts" "$@"\n`, { mode: 0o755 })
  model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      prompts.push(await request.text())
      const chunk = (delta: object, finish_reason: string | null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      return new Response(`${chunk({ role: "assistant", content: "Hello from the model" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  env = {
    HOME: root,
    // From source: the CLI's preload, for its server child too.
    BUN_OPTIONS: `--preload=${Bun.resolveSync("@opentui/solid/preload", cli)}`,
    KETE_DISABLE_MODELS_FETCH: "1",
    KETE_DISABLE_AUTOUPDATE: "1",
    KETE_CONFIG_DIR: path.join(root, "config"),
    XDG_CONFIG_HOME: path.join(root, "xdg-config"),
    XDG_DATA_HOME: path.join(root, "xdg-data"),
    XDG_STATE_HOME: path.join(root, "xdg-state"),
    XDG_CACHE_HOME: path.join(root, "xdg-cache"),
    KETE_CONFIG_CONTENT: JSON.stringify({
      providers: {
        fake: {
          name: "Fake",
          package: "aisdk:@ai-sdk/openai-compatible",
          settings: { baseURL: `http://127.0.0.1:${model.port}/v1`, apiKey: "key" },
          models: { fake: { name: "Fake" } },
        },
      },
    }),
  }
})
afterAll(async () => {
  await model?.stop(true)
  await fs.rm(root, { recursive: true, force: true })
})

describe.skipIf(process.platform === "win32")("the real kete run", () => {
  test("TypeScript", async () => {
    prompts = []
    const started = run("--say hello", { executable, env, cwd: path.join(root, "project"), model: "fake/fake" })
    const types = new Set<string>()
    for await (const event of started) types.add(event.type)
    expect([...types]).toEqual(expect.arrayContaining(["step_start", "text_delta", "text", "step_finish", "result"]))
    expect(await started.result()).toMatchObject({ status: "success", exitCode: 0, text: "Hello from the model" })
    expect(prompts.join()).toContain("--say hello")
  }, 90_000)

  test("Python", async () => {
    const script = `
import json, sys
from ketecode import run
with run("hello", executable=sys.argv[1], model="fake/fake") as started:
    print(json.dumps(started.result()))
`
    const child = Bun.spawn(["python3", "-c", script, executable], {
      cwd: path.join(root, "project"),
      env: { ...process.env, ...env, PYTHONPATH: path.resolve(import.meta.dir, "../../kete-sdk-python") },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
    expect(await child.exited, err).toBe(0)
    expect(JSON.parse(out)).toMatchObject({ status: "success", text: "Hello from the model" })
  }, 90_000)
})
