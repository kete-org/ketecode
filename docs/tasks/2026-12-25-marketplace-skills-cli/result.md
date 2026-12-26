# Result: Marketplace skills from the CLI

## What changed
- `packages/util/src/kete/marketplace.ts` (new): the client, hash checks and SKILL.md front matter.
- `packages/util/src/kete/skill-source.ts`, `skill-lock.ts`: the `marketplace` kind and `version`.
- `packages/cli/src/kete/skill-flow.ts`, `skill.ts`, `commands.ts`: add, update, list and help.
- `docs/platform/marketplace-v1.md` (contract copy), changelog, cards, contracts, parity plan.

## Checks
| Check | Result |
|---|---|
| `util`, `cli`, `server` suites; core `test/kete` | 638, 827, 164 and 1,880 pass, 0 fail |
| Full `core`, `tui` suites | 27 and 2 fail; the same tests fail on `main` on this Mac (no `rg` on PATH, bash 3.2, terminal art) |
| lint, typecheck (all packages), `upstream:check`, `card-check` | pass |
| End to end with the built binary | pass, before the review fixes (`handoff.md`) |
| Security review | no critical or high; findings fixed or recorded in `handoff.md` |

## Acceptance criteria
- [x] AC1, AC3–AC9 — `packages/cli/test/kete/skill-marketplace.test.ts`, `packages/util/test/kete/marketplace.test.ts`
- [x] AC2 — `packages/core/test/kete/marketplace-skill-md.test.ts`
- [x] AC10 — the checks above; existing skill test cases unchanged (two fields added to their shared `deps`)
- [x] AC11 — `handoff.md`

## Cards updated
`roles-skills`, `cli`, `contracts`, `repo-map`.
