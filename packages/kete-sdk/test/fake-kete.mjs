#!/usr/bin/env node
// Stands in for `kete run`: reports what it was given, then behaves as the prompt says.
import { appendFileSync } from "node:fs"
let prompt = ""
for await (const chunk of process.stdin) prompt += chunk
const line = (type, rest) => process.stdout.write(JSON.stringify({ type, timestamp: 1, sessionID: "ses_1", ...rest }) + "\n")
const result = (status, exitCode) => {
  line("result", { status, exitCode, text: "done", steps: 1, cost: 0.5, tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } }, durationMs: 5 })
  process.exitCode = exitCode
}
if (prompt === "usage") {
  process.stderr.write("Unknown agent: nope\n")
  process.exit(2)
}
process.stdout.write("worktree /somewhere\n")
line("given", { prompt, args: process.argv.slice(2), cwd: process.cwd(), extra: process.env.EXTRA })
if (prompt === "wait") {
  const timer = setInterval(() => line("text_delta", { delta: "." }), 10)
  process.on("SIGINT", () => {
    clearInterval(timer)
    appendFileSync(process.env.LOG, "interrupted")
    result("interrupted", 130)
  })
} else result(prompt === "fail" ? "error" : "success", prompt === "fail" ? 1 : 0)
