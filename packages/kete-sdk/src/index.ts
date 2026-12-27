// `kete run --format stream-json` (docs/run-output.md) as an async iterator. The prompt goes through stdin: a command
// line is visible to other users of the machine and limited in length.
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import path from "node:path"
import { createInterface } from "node:readline"

export type PermissionMode = "default" | "accept-edits" | "auto" | "ask" | "plan"

export interface Options {
  /** The project folder. Default: the current folder. */
  cwd?: string
  /** `provider/model`, optionally with `#variant`. Default: your configuration's. */
  model?: string
  agent?: string
  /** Continue this session, or create it with this ID. */
  session?: string
  /** Continue the folder's last session. */
  continue?: boolean
  title?: string
  /** What runs without asking. Nobody can answer a question in a run, so whatever would ask is refused. */
  permissionMode?: PermissionMode
  /** Files to attach. */
  files?: readonly string[]
  /** More folders the run may work in. */
  addDirs?: readonly string[]
  /** Load the folder's own configuration (plugins, hooks, MCP servers) without asking. Only for folders you trust. */
  trustProjectConfig?: boolean
  /** Include the model's thinking. */
  thinking?: boolean
  /** Added to this process's environment. */
  env?: Readonly<Record<string, string | undefined>>
  /** Stops the run. For a time limit: `AbortSignal.timeout(600_000)`. */
  signal?: AbortSignal
  /** The `kete` binary. Default: the `@ketecode/cli` package, else `kete` on the PATH. */
  executable?: string
}

interface Base {
  timestamp: number
  sessionID: string
}
export interface Tokens {
  input: number
  output: number
  reasoning: number
  cache: { read: number; write: number }
}
export interface TextEvent extends Base {
  type: "text" | "reasoning"
  part: { messageID: string; text: string }
}
export interface DeltaEvent extends Base {
  type: "text_delta" | "reasoning_delta"
  delta: string
}
export interface ToolEvent extends Base {
  type: "tool_use"
  part: { tool: string; state: Record<string, unknown> }
}
export interface StepEvent extends Base {
  type: "step_start" | "step_finish"
  part: { cost?: number; tokens?: Tokens }
}
export interface BackgroundEvent extends Base {
  type: "background_wait"
  jobs: { id: string; kind: string; title?: string }[]
}
export interface ErrorEvent extends Base {
  type: "error"
  error: { message?: string }
}
export interface Result extends Base {
  type: "result"
  status: "success" | "error" | "interrupted"
  exitCode: number
  /** The last message's text. */
  text: string
  error?: { message?: string }
  steps: number
  /** US dollars, without subagents. */
  cost: number
  tokens: Tokens
  durationMs: number
}
/** New types and fields can be added: ignore the ones you don't know. */
export type Event =
  | TextEvent
  | DeltaEvent
  | ToolEvent
  | StepEvent
  | BackgroundEvent
  | ErrorEvent
  | Result

/** `kete` ended without a result: a wrong option, a missing binary, or a killed process. */
export class KeteError extends Error {
  override readonly name = "KeteError"
  constructor(
    message: string,
    readonly exitCode: number | null,
  ) {
    super(message)
  }
}

export interface Run extends AsyncIterable<Event> {
  /** Runs to the end and gives the outcome. Check `status`: a failed run doesn't throw. */
  result(): Promise<Result>
}

function command(executable: string | undefined): [string, ...string[]] {
  if (executable !== undefined) return [executable]
  try {
    const manifest = createRequire(import.meta.url).resolve("@ketecode/cli/package.json")
    return [process.execPath, path.join(path.dirname(manifest), "bin", "kete.js")]
  } catch {
    return ["kete"]
  }
}

function args(options: Options) {
  // `--name=value`, so a value that starts with a dash stays a value.
  const value = (name: string, item: string | undefined) => (item === undefined ? [] : [`--${name}=${item}`])
  return [
    "run",
    "--format=stream-json",
    ...value("model", options.model),
    ...value("agent", options.agent),
    ...value("session", options.session),
    ...value("title", options.title),
    ...value("permission-mode", options.permissionMode),
    ...(options.files ?? []).flatMap((file) => value("file", file)),
    ...(options.addDirs ?? []).flatMap((directory) => value("add-dir", directory)),
    ...(options.continue ? ["--continue"] : []),
    ...(options.trustProjectConfig ? ["--trust-project-config"] : []),
    ...(options.thinking ? ["--thinking"] : []),
  ]
}

/** How long an interrupted run gets to cancel its session before it is killed. */
const GRACE_MS = 10_000

async function* events(prompt: string, options: Options): AsyncGenerator<Event, void, void> {
  options.signal?.throwIfAborted()
  const [file, ...prefix] = command(options.executable)
  const child = spawn(file, [...prefix, ...args(options)], {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  let failure: Error | undefined
  const closed = new Promise<number | null>((resolve) => {
    child.on("error", (error) => {
      failure = error
      // The output of a process that never started doesn't end by itself.
      lines.close()
      resolve(null)
    })
    child.on("close", (code) => resolve(code))
  })
  let stderr = ""
  child.stderr.setEncoding("utf8").on("data", (text: string) => (stderr = (stderr + text).slice(-8192)))
  // A run that ends before it read the prompt reports why itself.
  child.stdin.on("error", () => {})
  child.stdin.end(prompt)

  let killer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    if (killer !== undefined || child.exitCode !== null || child.signalCode !== null) return
    child.kill("SIGINT")
    killer = setTimeout(() => child.kill("SIGKILL"), GRACE_MS)
  }
  options.signal?.addEventListener("abort", stop, { once: true })
  let ended = false
  try {
    for await (const line of lines) {
      let event: Event
      try {
        event = JSON.parse(line) as Event
      } catch {
        // Not an event, such as the line `--worktree` prints.
        continue
      }
      ended ||= event.type === "result"
      yield event
    }
    const code = await closed
    if (ended) return
    if (options.signal?.aborted) throw options.signal.reason
    if (failure) throw new KeteError(`Couldn't start ${file}: ${failure.message}`, null)
    throw new KeteError(stderr.trim() || `kete ended without a result (exit code ${code})`, code)
  } finally {
    options.signal?.removeEventListener("abort", stop)
    stop()
    // The pipe must keep moving, or a run that is still printing can't end.
    child.stdout.resume()
    await closed
    clearTimeout(killer)
  }
}

/** Starts Kete Code on `prompt` when the run is iterated or its result asked for. */
export function run(prompt: string, options: Options = {}): Run {
  const iterator = events(prompt, options)
  let last: Result | undefined
  const watched = (async function* () {
    for await (const event of iterator) {
      if (event.type === "result") last = event
      yield event
    }
  })()
  return {
    [Symbol.asyncIterator]: () => watched,
    async result() {
      for await (const _ of watched);
      if (!last) throw new KeteError("The run was stopped before it had a result", null)
      return last
    },
  }
}
