import { beforeEach, expect, test } from "bun:test"
import path from "node:path"
import { takeDraft } from "../../src/component/prompt/draft-stash"
import type { BundleAction, Bundles } from "../../src/kete/bundles"
import { createAppFixture } from "../fixture/app"
import { tmpdir } from "../fixture/fixture"

// Other app tests can leave a home draft in the process-wide stash (as test/prompt-paste.test.tsx notes).
beforeEach(() => void takeDraft(undefined))

/** A flow that shows a long approval ending in the hook, asks, and says what was answered. */
function fake() {
  const actions: BundleAction[] = []
  const answers: boolean[] = []
  const bundles: Bundles = {
    overview: async () => ({ marketplaces: [{ name: "acme", source: "acme/tools" }], bundles: [{ name: "old", version: "1.0.0", marketplace: "acme" }] }),
    browse: async () => ["demo", "old"],
    run: async (action, io) => {
      actions.push(action)
      io.out(`first line\n${"more\n".repeat(80)}PreToolUse: node check.js\n`)
      const yes = await io.confirm("Go ahead?")
      answers.push(yes)
      io.out(yes ? "Done it.\n" : "cancelled; nothing was changed\n")
    },
  }
  return { actions, answers, bundles }
}

async function open(bundles: Bundles | undefined, height = 40) {
  const tmp = await tmpdir()
  const setup = await createAppFixture({ state: path.join(tmp.path, "state"), height, app: { name: "test", version: "test", channel: "test", bundles } })
  await setup.waitForFrame((frame) => frame.includes("╰"))
  await setup.mockInput.typeText("/bundle")
  return {
    setup,
    async [Symbol.asyncDispose]() {
      await setup[Symbol.asyncDispose]()
      await tmp[Symbol.asyncDispose]()
    },
  }
}

test("/bundle installs from a marketplace after showing the approval's end and a yes", async () => {
  const flow = fake()
  await using app = await open(flow.bundles)
  const { setup } = app
  setup.mockInput.pressEnter()
  const list = await setup.waitForFrame((frame) => frame.includes("Plugin bundles") && frame.includes("acme/tools"))
  expect(list).toContain("old")
  expect(list).toContain("Add a marketplace")
  await setup.mockInput.typeText("acme")
  await setup.waitForFrame((frame) => !frame.includes("Add a marketplace"))
  setup.mockInput.pressEnter()
  expect(await setup.waitForFrame((frame) => frame.includes("Marketplace acme") && frame.includes("demo"))).toContain("installed")
  setup.mockInput.pressEnter()
  const approval = await setup.waitForFrame((frame) => frame.includes("Go ahead?"))
  expect(approval).toContain("PreToolUse: node check.js")
  expect(approval).not.toContain("first line")
  expect(flow.answers).toEqual([])
  setup.mockInput.pressKey("y")
  await setup.waitForFrame((frame) => frame.includes("Done it."))
  expect(flow.actions).toEqual([{ type: "install", bundle: "demo", marketplace: "acme" }])
  expect(flow.answers).toEqual([true])
})

test("on a short terminal the question is still on screen, and closing it answers no", async () => {
  const flow = fake()
  await using app = await open(flow.bundles, 18)
  const { setup } = app
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("old 1.0.0"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Update") && frame.includes("Remove"))
  setup.mockInput.pressEnter()
  await setup.waitForFrame((frame) => frame.includes("Go ahead?"))
  expect(setup.captureCharFrame()).toContain("PreToolUse: node check.js")
  expect(setup.captureCharFrame()).toMatch(/y Yes +n No/)
  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => !frame.includes("Go ahead?"))
  expect(flow.actions).toEqual([{ type: "update", bundle: "old" }])
  expect(flow.answers).toEqual([false])
})

test("/bundle isn't offered when the server is on another computer", async () => {
  await using app = await open(undefined)
  const frame = await app.setup.waitForFrame((frame) => frame.includes("/bundle"))
  expect(frame).not.toContain("Plugin bundles")
})
