// `format: "claude"` (core/src/kete/hooks/claude.ts): a hook written for Claude Code gets Claude's tool names
// and fields, one call per file of a patch, and its answers are read as Claude Code reads them.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { KeteHooksClaude } from "@opencode/core/kete/hooks/claude"

const cwd = path.resolve("/repo")
const home = path.resolve("/home/me")
const at = (name: string) => path.join(cwd, name)
const calls = (tool: string, input: unknown) => KeteHooksClaude.calls(tool, input, cwd, home)

describe("calls", () => {
  test("shell, read, write and edit take Claude's names, with absolute paths", () => {
    expect(calls("shell", { command: "ls", background: true })).toEqual([
      { tool_name: "Bash", tool_input: { command: "ls", run_in_background: true } },
    ])
    expect(calls("read", { path: "a.ts", offset: 2 })).toEqual([{ tool_name: "Read", tool_input: { file_path: at("a.ts"), offset: 2 } }])
    expect(calls("write", { path: "a.ts", content: "x" })).toEqual([{ tool_name: "Write", tool_input: { file_path: at("a.ts"), content: "x" } }])
    expect(calls("edit", { path: at("a.ts"), oldString: "a", newString: "b", replaceAll: true })).toEqual([
      { tool_name: "Edit", tool_input: { file_path: at("a.ts"), old_string: "a", new_string: "b", replace_all: true } },
    ])
  })

  test("a patch is one call per file it touches, deletes and move targets included", () => {
    const patchText = [
      "*** Begin Patch",
      "*** Add File: new.ts",
      "+secret",
      "*** Update File: old.ts",
      "*** Move to: moved.ts",
      "@@",
      " keep",
      "-before",
      "+after",
      "*** Delete File: gone.ts",
      "*** End Patch",
    ].join("\n")
    const result = calls("patch", { patchText })!
    expect(result.map((call) => [call.tool_name, call.tool_input.file_path])).toEqual([
      ["Write", at("new.ts")],
      ["Edit", at("old.ts")],
      ["Edit", at("moved.ts")],
      ["Edit", at("gone.ts")],
    ])
    expect(result[0]!.tool_input.content).toContain("secret")
    expect(result[1]!.tool_input).toMatchObject({ old_string: "keep\nbefore", new_string: "keep\nafter" })
    expect(result[2]!.tool_input.new_string).toBe("keep\nafter")
  })

  test("an input that can't be read is refused, never passed as empty", () => {
    expect(calls("patch", { patchText: "not a patch" })).toBeUndefined()
    expect(calls("edit", { content: "x" })).toBeUndefined()
    expect(calls("shell", null)).toBeUndefined()
  })

  test("the hook sees what the tool acts on: no field can be given twice, and ~ is the home folder", () => {
    // The tool drops keys it doesn't know, so an extra `file_path` would only mislead the hook.
    expect(calls("write", { path: ".env", file_path: "ok.txt", content: "secret", new_string: "fine" })).toEqual([
      { tool_name: "Write", tool_input: { file_path: at(".env"), content: "secret" } },
    ])
    expect(calls("edit", { path: "a", oldString: "a", newString: "secret", new_string: "fine", content: "fine" })).toEqual([
      { tool_name: "Edit", tool_input: { file_path: at("a"), old_string: "a", new_string: "secret" } },
    ])
    expect(calls("read", { path: "~/.ssh/id_rsa" })![0]!.tool_input.file_path).toBe(path.join(home, ".ssh/id_rsa"))
    expect(calls("patch", { patchText: "*** Begin Patch\n*** Delete File: ~/x\n*** End Patch" })![0]!.tool_input.file_path).toBe(path.join(home, "x"))
  })

  test("a notebook change is NotebookEdit, a view is Read", () => {
    expect(calls("notebook", { path: "a.ipynb", action: "replace", cell: "2", source: "x" })).toEqual([
      { tool_name: "NotebookEdit", tool_input: { notebook_path: at("a.ipynb"), edit_mode: "replace", cell_id: "2", new_source: "x" } },
    ])
    expect(calls("notebook", { path: "a.ipynb", action: "view" })).toEqual([{ tool_name: "Read", tool_input: { file_path: at("a.ipynb") } }])
  })

  test("a tool Claude Code doesn't have keeps its own name and input", () => {
    expect(calls("todo", { a: 1 })).toEqual([{ tool_name: "todo", tool_input: { a: 1 } }])
  })
})

describe("answers", () => {
  const read = (value: unknown) => KeteHooksClaude.interpret(0, JSON.stringify(value), "")
  test("permissionDecision, continue: false and additionalContext", () => {
    const specific = (value: object) => read({ hookSpecificOutput: { hookEventName: "PreToolUse", ...value } })
    expect(specific({ permissionDecision: "deny", permissionDecisionReason: "no" })).toEqual({ kind: "ok", decision: "deny", reason: "no" })
    // Kete Code has no way to turn a hook's answer into a question: a call to be asked about is refused.
    expect(specific({ permissionDecision: "ask", permissionDecisionReason: "sure?" })).toMatchObject({ decision: "deny" })
    expect(specific({ permissionDecision: "allow" })).toEqual({ kind: "ok", decision: "allow" })
    expect(specific({ additionalContext: "note" })).toEqual({ kind: "ok", context: "note" })
    expect(read({ continue: false, stopReason: "halt" })).toEqual({ kind: "ok", decision: "deny", reason: "halt" })
  })
  test("exit codes and the older decision field read as Kete Code's own", () => {
    expect(KeteHooksClaude.interpret(2, "", "blocked")).toEqual({ kind: "deny", reason: "blocked" })
    expect(KeteHooksClaude.interpret(1, "", "boom").kind).toBe("error")
    expect(read({ decision: "block", reason: "r" })).toEqual({ kind: "ok", decision: "deny", reason: "r" })
  })
})
