import path from "path"
import fs from "fs/promises"
import { beforeEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { filesystem } from "@opencode/util/effect/app-node-platform"
import { KeteNotebook } from "@opencode/core/kete/notebook"
import { KeteTouchedFiles } from "@opencode/core/kete/touched-files"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { Tool } from "@opencode/core/tool"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"
import { permissionLayer } from "../lib/permission"
import { executeTool, toolIdentity } from "../lib/tool"

// `1.0` and the key order are what a parse and re-print would change.
const notebook = `{
 "cells": [
  {
   "cell_type": "markdown",
   "id": "intro",
   "metadata": {},
   "source": [
    "# Title\\n",
    "text"
   ]
  },
  {
   "cell_type": "code",
   "execution_count": 3,
   "id": "calc",
   "metadata": {
    "took": 1.0
   },
   "outputs": [
    {
     "name": "stdout",
     "output_type": "stream",
     "text": [
      "42\\n"
     ]
    },
    {
     "data": {
      "image/png": "iVBORw0KGgoBASE64",
      "text/plain": [
       "<Figure>"
      ]
     },
     "metadata": {},
     "output_type": "display_data"
    }
   ],
   "source": [
    "print(42)"
   ]
  }
 ],
 "metadata": {
  "scale": 1.0
 },
 "nbformat": 4,
 "nbformat_minor": 5
}
`
const change = (text: string, input: Omit<KeteNotebook.Input, "path">) => KeteNotebook.change(text, { path: "a.ipynb", ...input })
const cells = (text: string) => JSON.parse(text).cells

describe("view", () => {
  test("numbers the cells and shows text output, never image data", () => {
    const shown = KeteNotebook.view(KeteNotebook.parse(notebook), 0)
    expect(shown).toBe(
      "[0] markdown id=intro\n# Title\ntext\n\n[1] code id=calc\nprint(42)\n--- output\n42\n<Figure>\n[image/png not shown]",
    )
  })

  test("stops at the size limit and says where to go on", () => {
    const big = JSON.stringify({
      nbformat: 4,
      cells: Array.from({ length: 3 }, () => ({ cell_type: "raw", source: "x".repeat(KeteNotebook.MAX_VIEW - 100) })),
    })
    const parsed = KeteNotebook.parse(big)
    expect(KeteNotebook.view(parsed, 0)).toEndWith('[cells 1 to 2 not shown: view again with cell "1"]')
    expect(KeteNotebook.view(parsed, 2)).toStartWith("[2] raw")
  })

  test("refuses what isn't a version 4 notebook", () => {
    for (const text of ["", "{}", "[]", '{"nbformat": 3, "cells": []}'])
      expect(() => KeteNotebook.parse(text)).toThrow("not a version 4 Jupyter notebook")
  })
})

describe("change", () => {
  test("replace changes only that cell's source, and clears a code cell's outputs", () => {
    const out = change(notebook, { action: "replace", cell: "calc", source: "a = 1\nprint(a)\n" })
    expect(out.done).toBe("Replaced [1] code id=calc")
    expect(cells(out.text)[1]).toEqual({
      cell_type: "code", execution_count: null, id: "calc", metadata: { took: 1 }, outputs: [], source: ["a = 1\n", "print(a)\n"],
    })
    // Everything else keeps its bytes.
    const outputs = notebook.slice(notebook.indexOf('"outputs": ['), notebook.indexOf(',\n   "source": [\n    "print(42)"'))
    expect(out.text).toBe(
      notebook
        .replace('"execution_count": 3', '"execution_count": null')
        .replace(outputs, '"outputs": []')
        .replace('"print(42)"', '"a = 1\\n",\n    "print(a)\\n"'),
    )
  })

  test("a markdown cell keeps its shape", () => {
    const out = change(notebook, { action: "replace", cell: "0", source: "# New" })
    expect(cells(out.text)[0]).toEqual({ cell_type: "markdown", id: "intro", metadata: {}, source: ["# New"] })
    expect(out.text).toContain('"source": [\n    "# New"\n   ]')
  })

  test("insert goes after the named cell, or first, with an id only where the format has them", () => {
    const after = change(notebook, { action: "insert", cell: "intro", source: "x = 1" })
    expect(cells(after.text).map((cell: { id: string }) => cell.id)).toEqual(["intro", expect.stringMatching(/^[0-9a-f]{8}$/), "calc"])
    expect(cells(after.text)[1]).toMatchObject({ cell_type: "code", execution_count: null, outputs: [], source: ["x = 1"] })
    const last = change(notebook, { action: "insert", cell: "1", source: "end", cellType: "markdown" })
    expect(cells(last.text)[2]).toEqual({ cell_type: "markdown", id: expect.any(String), metadata: {}, source: ["end"] })
    const old = change(notebook.replace('"nbformat_minor": 5', '"nbformat_minor": 4'), { action: "insert", source: "first" })
    expect(cells(old.text)[0]).not.toHaveProperty("id")
    expect(old.text).toContain('"scale": 1.0')
  })

  test("works on an empty notebook, one line of JSON and CRLF", () => {
    const empty = change('{"cells":[],"nbformat":4}', { action: "insert", source: "a" })
    expect(cells(empty.text)).toHaveLength(1)
    expect(empty.text).not.toContain("\n  ")
    const crlf = change(notebook.replaceAll("\n", "\r\n"), { action: "replace", cell: "intro", source: "a\nb" })
    expect(crlf.text.replaceAll("\r\n", "")).not.toContain("\n")
    expect(cells(crlf.text)[0].source).toEqual(["a\n", "b"])
  })

  test("delete removes the cell and leaves valid JSON", () => {
    for (const [cell, left] of [["intro", "calc"], ["calc", "intro"]] as const)
      expect(cells(change(notebook, { action: "delete", cell }).text).map((item: { id: string }) => item.id)).toEqual([left])
  })

  test("says what is wrong", () => {
    const problem = (input: Omit<KeteNotebook.Input, "path">, text = notebook) => () => change(text, input)
    expect(problem({ action: "replace", cell: "9", source: "" })).toThrow('no cell "9" (the notebook has 2 cells)')
    expect(problem({ action: "replace", cell: "calc" })).toThrow("replace needs source")
    expect(problem({ action: "insert", cell: "calc" })).toThrow("insert needs source")
    expect(problem({ action: "delete" })).toThrow("delete needs cell")
    expect(problem({ action: "replace", cell: "calc", source: "print(42)" })).toThrow("already has this source")
    expect(problem({ action: "replace", cell: "calc", source: "x", cellType: "raw" })).toThrow("can't change a cell's type")
    // An id that is also another cell's number.
    expect(problem({ action: "delete", cell: "1" }, notebook.replace('"intro"', '"1"'))).toThrow("also a cell number")
  })
})

test("only a change counts as touching the file", () => {
  expect(KeteTouchedFiles.from("notebook", { path: "a.ipynb", action: "view" })).toEqual([])
  expect(KeteTouchedFiles.from("notebook", { path: "a.ipynb", action: "delete" })).toEqual([{ path: "a.ipynb", operation: "edit" }])
})

const asked: Permission.AssertInput[] = []
let denied: string | undefined
beforeEach(() => {
  asked.length = 0
  denied = undefined
})

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Session.node, LocationServiceMap.node, filesystem, Global.node]), [
    Permission.node.replace(
      permissionLayer({
        assert: (input) =>
          Effect.suspend(() => {
            asked.push(input)
            return input.action === denied
              ? Effect.fail(new Permission.BlockedError({ rules: [], permission: input.action, resources: input.resources }))
              : Effect.void
          }),
      }),
    ),
    Global.node.replace(tempGlobalLayer),
    offlineModels,
  ]),
)

describe("the notebook tool with every built-in plugin", () => {
  const withNotebook = <A, R>(
    body: (file: string, call: (input: Record<string, unknown>) => Effect.Effect<{ status: string; text: string }>) => Effect.Effect<A, unknown, R>,
  ) =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const tmp = yield* Effect.promise(() => fs.realpath(folder.path))
      const file = path.join(tmp, "a.ipynb")
      yield* Effect.promise(() => fs.writeFile(file, notebook))
      const services = yield* LocationServiceMap.Service
      const ref = Location.Ref.make({ directory: AbsolutePath.make(tmp) })
      const session = yield* (yield* Session.Service).create({ location: ref })
      return yield* Effect.gen(function* () {
        yield* (yield* Plugin.Service).awaitActivation
        const registry = yield* Tool.Service
        let n = 0
        return yield* body(file, (input) =>
          executeTool(registry, {
            sessionID: session.id,
            ...toolIdentity,
            call: { type: "tool-call", id: `call_${n++}`, name: "notebook", input: { path: "a.ipynb", ...input } },
          }).pipe(Effect.map((settled) => ({ status: settled.status, text: JSON.stringify(settled) })), Effect.orDie),
        )
      }).pipe(Effect.provide(services.get(ref)))
    })
  const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf8"))

  it.live("a view asks to read; a change asks to edit, with its diff", () =>
    withNotebook((file, call) =>
      Effect.gen(function* () {
        const viewed = yield* call({ action: "view" })
        expect(viewed.status, viewed.text).toBe("completed")
        expect(asked).toMatchObject([{ action: "read", resources: ["a.ipynb"] }])
        const changed = yield* call({ action: "replace", cell: "calc", source: "print(1)" })
        expect(changed.status, changed.text).toBe("completed")
        expect(asked[1]).toMatchObject({
          action: "edit",
          resources: ["a.ipynb"],
          metadata: { files: [{ patch: expect.stringContaining('+    "print(1)"') }] },
        })
        // Its own change is one it has seen.
        expect((yield* call({ action: "delete", cell: "0" })).status).toBe("completed")
        expect(cells(yield* read(file))).toHaveLength(1)
      }),
    ),
  )

  it.live("a denied read shows nothing and a denied edit changes nothing", () =>
    withNotebook((file, call) =>
      Effect.gen(function* () {
        yield* call({ action: "view" })
        denied = "read"
        const viewed = yield* call({ action: "view" })
        expect(viewed.status).toBe("error")
        expect(viewed.text).not.toContain("print(42)")
        denied = "edit"
        expect((yield* call({ action: "delete", cell: "0" })).status).toBe("error")
        // What is wrong with the request would tell about the file.
        expect((yield* call({ action: "delete", cell: "9" })).text).not.toContain("2 cells")
        expect(yield* read(file)).toBe(notebook)
      }),
    ),
  )

  it.live("a change needs an up-to-date view: numbers may name other cells by now", () =>
    withNotebook((file, call) =>
      Effect.gen(function* () {
        expect((yield* call({ action: "delete", cell: "0" })).text).toContain("View it with the notebook tool")
        yield* call({ action: "view" })
        const theirs = notebook.replace("# Title", "# Theirs")
        yield* Effect.promise(() => fs.writeFile(file, theirs))
        expect((yield* call({ action: "delete", cell: "0" })).status).toBe("error")
        expect(yield* read(file)).toBe(theirs)
        yield* call({ action: "view" })
        expect((yield* call({ action: "delete", cell: "0" })).status).toBe("completed")
      }),
    ),
  )

  it.live("refuses other files", () =>
    withNotebook((_, call) =>
      Effect.gen(function* () {
        expect((yield* call({ path: "a.json", action: "view" })).text).toContain("not a .ipynb file")
        expect((yield* call({ path: "missing.ipynb", action: "view" })).text).toContain("File not found")
      }),
    ),
  )
})
