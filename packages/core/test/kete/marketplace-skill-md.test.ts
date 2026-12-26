// The SKILL.md the CLI writes for a marketplace skill (util/src/kete/marketplace.ts) must load through
// core's own parser with a description: the model is only offered skills that have one.
import { describe, expect, test } from "bun:test"
import { KeteMarketplace } from "@opencode/util/kete/marketplace"
import { SkillFile } from "../../src/config/plugin/skill-file"

describe("marketplace SKILL.md", () => {
  test.each([
    ['Use when asked to "audit": it\'s # not a comment', undefined],
    ["{a: b} [c] & *d | > %e @f `g` \\n \\ é 日本 🎉", undefined],
    ["line one\nline two\r\n---\nname: evil", "line one line two --- name: evil"],
    ["- key: value", undefined],
    ["true", undefined],
    ["\ud800 lone", undefined],
    ["a\u0085b\u2028c\u007fd\ufeffe", "a b c d\ufeffe"],
  ])("%j is its description", (summary, expected) => {
    const body = "# Title\n\n---\n\ntext\n"
    const parsed = SkillFile.parse("/skills", "/skills/demo/SKILL.md", KeteMarketplace.skillMd({ slug: "demo", name: "Demo", summary }, body))
    if (parsed._tag !== "Parsed") throw new Error(`skipped: ${parsed.reason}`)
    expect(parsed.skill).toMatchObject({ id: "demo", name: "demo", description: expected ?? summary })
    expect(parsed.skill.autoinvoke).toBeUndefined()
    expect(parsed.skill.content.trim()).toBe(body.trim())
  })
})
