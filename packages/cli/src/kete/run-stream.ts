// `kete run --format stream-json` (docs/run-output.md): the lines `--format json` prints, plus text as it is
// written (`text_delta`, and `reasoning_delta` with --thinking) and one last `result` line with the outcome.
// The run loop (../run/noninteractive.ts, ../run/run.ts) reports each JSON line it prints to `record`.
// Ctrl+C interrupts the handler before the run loop has settled, so `result` closes the output: nothing follows it.

export * as KeteRunStream from "./run-stream"

type Tokens = { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
type Line = {
  readonly sessionID?: string
  readonly part?: { readonly messageID?: unknown; readonly text?: unknown; readonly cost?: number; readonly tokens?: Tokens }
  readonly error?: unknown
}

export type Stream = ReturnType<typeof make>

export function make(now: () => number = Date.now) {
  const started = now()
  const tokens: Tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
  let sessionID = ""
  let messageID: unknown
  let text = ""
  let steps = 0
  let cost = 0
  let error: unknown
  let closed = false
  return {
    closed: () => closed,
    /** One line of the output, as printed. */
    record(type: string, line: Line) {
      if (line.sessionID) sessionID = line.sessionID
      if (type === "error") error ??= line.error
      // The answer is the last message's text; earlier messages are remarks between tool calls.
      if (line.part?.messageID !== undefined && line.part.messageID !== messageID) {
        messageID = line.part.messageID
        text = ""
      }
      if (type === "text" && typeof line.part?.text === "string") text += line.part.text
      if (type !== "step_finish") return
      steps++
      cost += line.part?.cost ?? 0
      const used = line.part?.tokens
      if (!used) return
      tokens.input += used.input
      tokens.output += used.output
      tokens.reasoning += used.reasoning
      tokens.cache.read += used.cache.read
      tokens.cache.write += used.cache.write
    },
    /** Prints the `result` line. The outcome is the process's exit code, so the two can't disagree. */
    finish() {
      if (closed) return
      closed = true
      const exitCode = Number(process.exitCode ?? 0)
      const status = exitCode === 0 ? "success" : exitCode === 130 ? "interrupted" : "error"
      const result = { type: "result", timestamp: now(), sessionID, status, exitCode, text, error, steps, cost, tokens, durationMs: now() - started }
      process.stdout.write(JSON.stringify(result) + "\n")
    },
    /** Ctrl+C: the handler is interrupted, and the process then exits with 130. */
    interrupt() {
      process.exitCode = 130
      this.finish()
    },
  }
}
