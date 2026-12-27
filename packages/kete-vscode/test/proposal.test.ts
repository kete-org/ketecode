import { describe, expect, test } from "bun:test"
import { proposal, sides } from "../src/proposal"

const header = "Index: src/app.ts\n===================================================================\n--- src/app.ts\n+++ src/app.ts\n"
const files = [{ file: "src/app.ts", patch: header, status: "modified", additions: 0, deletions: 0 }]

describe("proposal", () => {
  test("an edit request with its patches", () => {
    expect(proposal({ id: "per_1", sessionID: "ses_1", action: "edit", metadata: { files } })).toEqual({
      id: "per_1",
      sessionID: "ses_1",
      files: [{ file: "src/app.ts", patch: header }],
    })
  })

  test("nothing for other requests, or when a file can't be shown", () => {
    for (const request of [
      undefined,
      { id: "per_1", sessionID: "ses_1", action: "shell", metadata: { files } },
      { id: "per_1", sessionID: "ses_1", action: "edit" },
      { id: "per_1", sessionID: "ses_1", action: "edit", metadata: { files: [] } },
      { id: "per_1", sessionID: "ses_1", action: "edit", metadata: { files: [...files, { file: "b.ts" }] } },
    ])
      expect(proposal(request)).toBeUndefined()
  })
})

describe("sides", () => {
  test("a change in the middle of a file gives both whole files", () => {
    const current = Array.from({ length: 10 }, (_, index) => `line ${index + 1}`).join("\n") + "\n"
    const patch = `${header}@@ -4,3 +4,4 @@\n line 4\n-line 5\n+line five\n+line 5b\n line 6\n`
    expect(sides(patch, current)).toEqual({ before: current, after: current.replace("line 5\n", "line five\nline 5b\n"), partial: false })
  })

  test("later hunks land on the lines the earlier ones moved", () => {
    const patch = `${header}@@ -1,2 +1,1 @@\n-a\n b\n@@ -4,1 +3,2 @@\n d\n+e\n`
    expect(sides(patch, "a\nb\nc\nd\n").after).toBe("b\nc\nd\ne\n")
  })

  test("a new file and a deleted file", () => {
    expect(sides(`${header}@@ -0,0 +1,2 @@\n+one\n+two\n`, undefined)).toEqual({ before: "", after: "one\ntwo\n", partial: false })
    expect(sides(`${header}@@ -1,2 +0,0 @@\n-one\n-two\n`, "one\ntwo\n")).toEqual({ before: "one\ntwo\n", after: "", partial: false })
  })

  test("CRLF, a byte order mark and a missing last newline", () => {
    expect(sides(`${header}@@ -1,2 +1,2 @@\n a\r\n-b\r\n+c\r\n`, "\uFEFFa\r\nb\r\n").after).toBe("a\r\nc\r\n")
    expect(sides(`${header}@@ -1,1 +1,1 @@\n-a\n+b\n\\ No newline at end of file\n`, "a\n").after).toBe("b")
  })

  test("a patch that doesn't fit the file gives only the changed part", () => {
    const patch = `${header}@@ -4,2 +4,2 @@\n same\n-old\n+new\n`
    for (const current of ["another file\n", undefined])
      expect(sides(patch, current)).toEqual({ before: "same\nold\n", after: "same\nnew\n", partial: true })
  })
})
