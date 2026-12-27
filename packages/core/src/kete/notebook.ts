// The `notebook` tool: shows a Jupyter notebook (.ipynb) as numbered cells and changes one cell at a time.
//
// A notebook is JSON, so `read` returns escaped source lines and base64 images, and `edit` has to match that
// escaping. This shows only sources and short text outputs, and changes a cell without the model writing JSON.
//
// - Changes are JSON text edits (jsonc-parser), not a parse and re-print of the file: everything outside the cell
//   keeps its bytes (numbers such as 1.0, key order, indentation), so diffs stay small.
// - Files go through `edit`'s path: external-directory and edit approval with a diff, the file lock, no-follow opens.
//   Viewing asks for `read`, like the read tool.
// - A changed code cell loses its outputs and execution count: they came from the old source.
// - Cell numbers shift when someone else edits the file, so a change needs an up-to-date view (`stale-write.ts`).

export * as KeteNotebook from "./notebook.js"

import { randomBytes } from "node:crypto"
import { ToolFailure } from "@opencode/ai/effect"
import type { Context as PluginContext } from "@opencode/plugin/effect/plugin"
import { Effect, Schema } from "effect"
import { applyEdits, modify } from "jsonc-parser"
import { FileMutation } from "../file-mutation.js"
import { FileWrite } from "../file-write.js"
import { Permission } from "../permission.js"
import { fileDiff } from "../tool/plugin/file-diff.js"
import { toolFailure } from "../tool/runtime.js"
import { KeteVerifiedOpen } from "./verified-open.js"

export const name = "notebook"

/** Characters of one cell's text output a view shows, and of a whole view. */
export const MAX_OUTPUT = 1000
export const MAX_VIEW = 50_000

export const description =
  "View a Jupyter notebook (.ipynb) as numbered cells, or replace, insert or delete one cell. Use this instead of read and edit for notebooks. View first: cells are named by the id or number a view shows. Changing a code cell clears its outputs; this tool doesn't run cells."

export const Input = Schema.Struct({
  path: Schema.String.annotate({ description: "Path to the .ipynb file" }),
  action: Schema.Literals(["view", "replace", "insert", "delete"]).annotate({ description: "What to do" }),
  cell: Schema.optionalKey(Schema.String).annotate({
    description:
      "Cell id or number. replace, delete: the cell. insert: the new cell goes after it; omit to insert at the start. view: start at this cell; omit for the first.",
  }),
  source: Schema.optionalKey(Schema.String).annotate({ description: "replace, insert: the cell's complete new source" }),
  cellType: Schema.optionalKey(Schema.Literals(["code", "markdown", "raw"])).annotate({
    description: "insert: the new cell's type (default code)",
  }),
})
export type Input = typeof Input.Type

export const Output = Schema.String

const Text = Schema.Union([Schema.String, Schema.Array(Schema.String)])
const Cell = Schema.Struct({
  cell_type: Schema.String,
  id: Schema.optionalKey(Schema.String),
  source: Text,
  outputs: Schema.optionalKey(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
})
type Cell = typeof Cell.Type
const Notebook = Schema.Struct({
  nbformat: Schema.Number,
  nbformat_minor: Schema.optionalKey(Schema.Number),
  cells: Schema.Array(Cell),
})
type Notebook = typeof Notebook.Type
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Notebook))
const decodeText = Schema.decodeUnknownOption(Text)

/** A problem the model can act on. */
export class Problem extends Error {}

const joined = (text: typeof Text.Type) => (typeof text === "string" ? text : text.join(""))
/** nbformat's own form: one string per line, each keeping its line break. */
const lines = (source: string) => source.match(/[^\n]*\n|[^\n]+$/g) ?? []

export function parse(text: string): Notebook {
  const notebook = decode(text)
  if (notebook._tag === "None" || notebook.value.nbformat !== 4)
    throw new Problem("not a version 4 Jupyter notebook. Use read and edit for this file.")
  return notebook.value
}

/** The index of the cell `ref` names: an id, else a number. */
export function find(cells: ReadonlyArray<Cell>, ref: string): number {
  const id = cells.findIndex((cell) => cell.id === ref)
  const number = /^\d+$/.test(ref) && Number(ref) < cells.length ? Number(ref) : -1
  if (id !== -1 && number !== -1 && id !== number)
    throw new Problem(`"${ref}" is the id of cell ${id} and also a cell number. Use the id of the cell you mean.`)
  const index = id !== -1 ? id : number
  if (index === -1) throw new Problem(`no cell "${ref}" (the notebook has ${cells.length} cells). View it again.`)
  return index
}

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}\n[${text.length - max} more characters]` : text

function output(item: Readonly<Record<string, unknown>>): string {
  if (item.output_type === "error") return `${String(item.ename)}: ${String(item.evalue)}`
  const data = typeof item.data === "object" && item.data !== null ? new Map(Object.entries(item.data)) : undefined
  const text = decodeText(item.text ?? data?.get("text/plain"))
  const other = [...(data?.keys() ?? [])].filter((type) => type !== "text/plain")
  return [text._tag === "Some" ? joined(text.value).trimEnd() : "", other.length ? `[${other.join(", ")} not shown]` : ""]
    .filter((part) => part !== "")
    .join("\n")
}

const label = (cell: Cell, index: number) => `[${index}] ${cell.cell_type}${cell.id === undefined ? "" : ` id=${cell.id}`}`

/** The notebook from cell `from` on, as far as `MAX_VIEW` allows; always at least one cell. */
export function view(notebook: Notebook, from: number): string {
  if (notebook.cells.length === 0) return "The notebook has no cells."
  const parts: string[] = []
  let size = 0
  for (const [index, cell] of notebook.cells.entries()) {
    if (index < from) continue
    const out = cut((cell.outputs ?? []).map(output).filter(Boolean).join("\n"), MAX_OUTPUT)
    const part = `${label(cell, index)}\n${joined(cell.source)}${out ? `\n--- output\n${out}` : ""}`
    if (parts.length > 0 && size + part.length > MAX_VIEW) {
      parts.push(`[cells ${index} to ${notebook.cells.length - 1} not shown: view again with cell "${index}"]`)
      break
    }
    parts.push(cut(part, MAX_VIEW))
    size += part.length
  }
  return parts.join("\n\n")
}

/** The notebook's text after a change, and what was done. */
export function change(text: string, input: Input): { readonly text: string; readonly done: string } {
  const notebook = parse(text)
  const eol = text.includes("\r\n") ? "\r\n" : "\n"
  const indent = /^\{\r?\n([ \t]+)"/.exec(text)?.[1]
  // A notebook on one line stays on one line.
  const formattingOptions =
    indent === undefined ? undefined : { insertSpaces: !indent.startsWith("\t"), tabSize: indent.startsWith("\t") ? 1 : indent.length, eol }
  const set = (current: string, path: (string | number)[], value: unknown, isArrayInsertion = false) =>
    applyEdits(current, modify(current, path, value, { isArrayInsertion, ...(formattingOptions ? { formattingOptions } : {}) }))

  if (input.action === "insert") {
    if (input.source === undefined) throw new Problem("insert needs source.")
    const index = input.cell === undefined ? 0 : find(notebook.cells, input.cell) + 1
    const type = input.cellType ?? "code"
    // Cell ids came with nbformat 4.5; older notebooks don't allow them.
    const id = (notebook.nbformat_minor ?? 0) >= 5 ? { id: randomBytes(4).toString("hex") } : {}
    const cell = {
      cell_type: type,
      ...(type === "code" ? { execution_count: null } : {}),
      ...id,
      metadata: {},
      ...(type === "code" ? { outputs: [] } : {}),
      source: lines(input.source),
    }
    return { text: set(text, ["cells", index], cell, true), done: `Inserted ${label(cell, index)}` }
  }
  if (input.cell === undefined) throw new Problem(`${input.action} needs cell.`)
  const index = find(notebook.cells, input.cell)
  const cell = notebook.cells[index]!
  if (input.action === "delete") return { text: set(text, ["cells", index], undefined), done: `Deleted ${label(cell, index)}` }
  if (input.source === undefined) throw new Problem("replace needs source.")
  if (input.cellType !== undefined && input.cellType !== cell.cell_type)
    throw new Problem("replace can't change a cell's type: delete it and insert a new one.")
  if (joined(cell.source) === input.source) throw new Problem("the cell already has this source.")
  let next = set(text, ["cells", index, "source"], typeof cell.source === "string" ? input.source : lines(input.source))
  if (cell.cell_type === "code") {
    next = set(next, ["cells", index, "outputs"], [])
    next = set(next, ["cells", index, "execution_count"], null)
  }
  return { text: next, done: `Replaced ${label(cell, index)}` }
}

const attempt = <A>(path: string, run: () => A) =>
  Effect.try({
    try: run,
    catch: (error) =>
      new ToolFailure({ message: error instanceof Problem ? `${path}: ${error.message}` : `Unable to use ${path}`, error }),
  })

export const Plugin = {
  id: "kete.notebook",
  effect: Effect.fn("KeteNotebook.Plugin")(function* (ctx: PluginContext) {
    const fileMutation = yield* FileMutation.Service
    const fileWrite = yield* FileWrite.Service
    const permission = yield* Permission.Service

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, context) =>
            Effect.gen(function* () {
              if (!input.path.toLowerCase().endsWith(".ipynb"))
                return yield* new ToolFailure({ message: `${input.path} is not a .ipynb file. Use read and edit.` })
              const target = yield* fileWrite.target(input.path, context)
              if (input.action === "view")
                yield* permission.assert({
                  action: "read",
                  resources: [target.resource],
                  save: ["*"],
                  ...Permission.invocation(context),
                })
              const original = yield* FileMutation.readEditableText(target.environment.files, target.absolute).pipe(
                Effect.catchTag("Environment.NotFound", () =>
                  Effect.fail(new ToolFailure({ message: `File not found: ${input.path}` })),
                ),
              )
              if (input.action === "view") {
                const shown = yield* attempt(input.path, () => {
                  const notebook = parse(original.text)
                  return view(notebook, input.cell === undefined ? 0 : find(notebook.cells, input.cell))
                })
                return { output: shown }
              }
              const changed = yield* attempt(input.path, () => change(original.text, input)).pipe(
                // The reason says something about the file, so a refused edit must not reach it.
                Effect.tapError(() => fileWrite.authorize(target, context)),
              )
              const preview = fileDiff(target.resource, original.text, changed.text)
              yield* fileWrite.authorize(target, context, preview)
              const result = yield* fileWrite.commit(target, changed.text)
              return {
                output: `${changed.done} in ${result.resource}`,
                metadata: {
                  files: [result.formatted === undefined ? preview : fileDiff(result.resource, original.text, result.formatted)],
                },
              }
            }).pipe(
              fileMutation.withLock([input.path]),
              Effect.mapError(toolFailure(`Unable to use ${input.path}`)),
              KeteVerifiedOpen.scoped,
            ),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
