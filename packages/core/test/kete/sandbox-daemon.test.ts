// How a sandboxed command is handed to the process daemon (kete/sandbox/plans.ts, forDaemon).
import { describe, expect, test } from "bun:test"
import { KeteSandboxPlans } from "@opencode/core/kete/sandbox/plans"
import type { Policy } from "@opencode/core/kete/sandbox/policy"

const policy: Policy = {
  workspace: "/",
  network: false,
  loopback: false,
  gitDirectories: [],
  sockets: [],
  writable: [],
  pinned: [],
  readOnly: [],
  masked: [],
  overlays: [],
  hidden: [],
  visible: [],
  tmpfs: [],
}
const invocation = (mechanism?: KeteSandboxPlans.Plan["mechanism"]) => {
  const value = {}
  if (mechanism) KeteSandboxPlans.attach(value, { mechanism, executable: "/usr/bin/bwrap", policy, cwd: "/" })
  return value
}

describe("a command handed to the process daemon", () => {
  test("only a bubblewrap sandbox gets a parent of its own", () => {
    const command = { file: "/bin/sh", args: ["-c", "true"] }
    expect(KeteSandboxPlans.forDaemon(invocation(), command)).toEqual(command)
    expect(KeteSandboxPlans.forDaemon(invocation("seatbelt"), command)).toEqual(command)
    expect(KeteSandboxPlans.forDaemon(invocation("bubblewrap"), command)).not.toEqual(command)
  })

  test.skipIf(process.platform === "win32")("that parent stays until the command ends, and passes on its arguments and exit code", async () => {
    const script = 'echo "$PPID"; printf "%s|" "$@"; exit 3'
    const command = KeteSandboxPlans.forDaemon(invocation("bubblewrap"), {
      file: "/bin/sh",
      args: ["-c", script, "sh", "a b", "$HOME", "'", ""],
    })
    const child = Bun.spawn([command.file, ...command.args], { stdout: "pipe" })
    // The command's parent is the process that was started, not the one that started it.
    expect(await new Response(child.stdout).text()).toBe(`${child.pid}\na b|$HOME|'||`)
    expect(await child.exited).toBe(3)
  })
})
