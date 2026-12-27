// `format: "claude"` on a hook: the command was written for Claude Code, so it gets Claude Code's tool names
// and fields and its answers are read as Claude Code's (docs/hooks.md). Without this a Claude hook would find
// none of the fields it looks for and let every call through.
//
// A patch touches several files and Claude's tools one each, so it becomes one call per file: the hook runs
// for each. A tool input that can't be read this way is refused (undefined), never passed on as empty.

export * as KeteHooksClaude from "./claude.js"

import { Result } from "effect"
import { Global } from "@opencode/util/global"
import { Patch } from "@opencode/util/patch"
import { FileAccess } from "../../file-access.js"
import { EditTool } from "../../tool/plugin/edit.js"
import { GlobTool } from "../../tool/plugin/glob.js"
import { GrepTool } from "../../tool/plugin/grep.js"
import { ReadTool } from "../../tool/plugin/read.js"
import { ShellTool } from "../../tool/plugin/shell.js"
import { WebFetchTool } from "../../tool/plugin/webfetch.js"
import { WebSearchTool } from "../../tool/plugin/websearch.js"
import { WriteTool } from "../../tool/plugin/write.js"
import { KeteNotebook } from "../notebook.js"
import { KeteHooksRun } from "./run.js"

export interface Call {
  readonly tool_name: string
  readonly tool_input: Readonly<Record<string, unknown>>
}

/** Kete Code's tools as Claude Code's: the name, the fields that are called something else, the one required. */
const tools: Record<string, { name: string; fields?: Record<string, string>; required: string }> = {
  shell: { name: "Bash", fields: { background: "run_in_background" }, required: "command" },
  read: { name: "Read", fields: { path: "file_path" }, required: "path" },
  write: { name: "Write", fields: { path: "file_path" }, required: "path" },
  edit: {
    name: "Edit",
    fields: { path: "file_path", oldString: "old_string", newString: "new_string", replaceAll: "replace_all" },
    required: "path",
  },
  notebook: {
    name: "NotebookEdit",
    fields: { path: "notebook_path", action: "edit_mode", cell: "cell_id", source: "new_source", cellType: "cell_type" },
    required: "path",
  },
  glob: { name: "Glob", required: "pattern" },
  grep: { name: "Grep", required: "pattern" },
  webfetch: { name: "WebFetch", required: "url" },
  websearch: { name: "WebSearch", required: "query" },
}

/** The fields each tool really has. Read when needed: these modules may still be loading when this one is. */
const inputs: Record<string, () => object> = {
  shell: () => ShellTool.Input.fields,
  read: () => ReadTool.Input.fields,
  write: () => WriteTool.Input.fields,
  edit: () => EditTool.Input.fields,
  notebook: () => KeteNotebook.Input.fields,
  glob: () => GlobTool.Input.fields,
  grep: () => GrepTool.Input.fields,
  webfetch: () => WebFetchTool.Input.fields,
  websearch: () => WebSearchTool.Input.fields,
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The calls a Claude Code hook sees for this tool call, or undefined when the input can't be read. */
export function calls(tool: string, input: unknown, cwd: string, home = Global.Path.home): ReadonlyArray<Call> | undefined {
  // As the tools resolve a path (`~` included), or the hook would check another file.
  const resolve = (file: string) => FileAccess.resolvePath(cwd, file, home)
  if (tool === "patch") return isRecord(input) && typeof input.patchText === "string" ? patch(input.patchText, resolve) : undefined
  if (tool === "notebook" && isRecord(input) && input.action === "view")
    return typeof input.path === "string" ? [{ tool_name: "Read", tool_input: { file_path: resolve(input.path) } }] : undefined
  const known = Object.hasOwn(tools, tool) ? tools[tool] : undefined
  if (!known) return [{ tool_name: tool, tool_input: isRecord(input) ? input : {} }]
  if (!isRecord(input) || typeof input[known.required] !== "string") return undefined
  // A tool ignores fields it doesn't have. The hook must not see them: a `new_string` or `file_path` the model added
  // would stand in for the real value.
  const fields = inputs[tool]!()
  const renamed = Object.entries(input).filter(([key]) => Object.hasOwn(fields, key)).map(([key, value]): [string, unknown] => {
    const name = known.fields?.[key] ?? key
    return [name, name === "file_path" || name === "notebook_path" ? resolve(String(value)) : value]
  })
  return [{ tool_name: known.name, tool_input: Object.fromEntries(renamed) }]
}

function patch(text: string, resolve: (file: string) => string): Call[] | undefined {
  const parsed = Patch.parse(text)
  if (Result.isFailure(parsed)) return undefined
  const edit = (file: string, before: string, after: string): Call => ({
    tool_name: "Edit",
    tool_input: { file_path: resolve(file), old_string: before, new_string: after },
  })
  return parsed.success.flatMap((hunk): Call[] => {
    if (hunk.type === "add") return [{ tool_name: "Write", tool_input: { file_path: resolve(hunk.path), content: hunk.contents } }]
    // Claude Code has no delete tool; the file still has to pass a hook that protects it.
    if (hunk.type === "delete") return [edit(hunk.path, "", "")]
    const before = hunk.chunks.flatMap((chunk) => chunk.oldLines).join("\n")
    const after = hunk.chunks.flatMap((chunk) => chunk.newLines).join("\n")
    return [hunk.path, ...(hunk.movePath ? [hunk.movePath] : [])].map((file) => edit(file, before, after))
  })
}

/** The payloads a hook is run with for an event: one per call for the tool events, else one. */
export function payloads(
  event: string,
  payload: Readonly<Record<string, unknown>>,
  input: { readonly sessionID: string; readonly cwd: string },
): ReadonlyArray<Record<string, unknown>> | undefined {
  const { tool, tool_input, tool_result, ...rest } = payload
  const base = {
    hook_event_name: event,
    session_id: input.sessionID,
    cwd: input.cwd,
    ...(event === "SessionStart" ? { source: "startup" } : {}),
    ...(event === "Stop" || event === "SubagentStop" ? { stop_hook_active: false } : {}),
    ...rest,
  }
  if (typeof tool !== "string") return [base]
  return calls(tool, tool_input, input.cwd)?.map((call) => ({
    ...base,
    ...call,
    ...(isRecord(tool_result) ? { tool_response: tool_result.output ?? tool_result.error } : {}),
  }))
}

/** Reads a finished command's answer: Claude Code's JSON fields, then Kete Code's own rules. */
export function interpret(exit: number, stdout: string, stderr: string): KeteHooksRun.Outcome {
  if (exit === 0 && stdout.trim().startsWith("{")) {
    const value = parse(stdout)
    if (isRecord(value)) {
      const specific = isRecord(value.hookSpecificOutput) ? value.hookSpecificOutput : {}
      const decision = specific.permissionDecision
      const context = specific.additionalContext
      return KeteHooksRun.interpret(
        0,
        JSON.stringify({
          ...value,
          ...(typeof context === "string" ? { context } : {}),
          ...(decision === "allow" ? { decision } : {}),
          // "ask": a hook's answer can't become a question here, so the call is refused rather than let through.
          ...(decision === "deny" || decision === "ask" ? { decision: "deny", reason: specific.permissionDecisionReason } : {}),
          ...(value.continue === false ? { decision: "deny", reason: value.stopReason } : {}),
        }),
        "",
      )
    }
  }
  return KeteHooksRun.interpret(exit, stdout, stderr)
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
