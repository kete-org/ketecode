# Plan: Marketplace skills from the CLI

Test first in each step: write the test, see it fail, then the code.

| File | Change |
|---|---|
| `docs/platform/marketplace-v1.md` | new: exact copy of the platform's contract |
| `packages/util/src/kete/marketplace.ts` | new: client, response schemas, `contentHash`, `SKILL.md` front matter |
| `packages/util/src/kete/skill-source.ts` | `marketplace` kind in `Source`, `parse`, `display`, `policyResource` |
| `packages/util/src/kete/skill-lock.ts` | optional `version` |
| `packages/cli/src/kete/skill-flow.ts` | fetch, checks, review lines, `update`/`list`; `Deps.marketplace`, `Deps.version` |
| `packages/cli/src/kete/skill.ts` | real deps: account, key, offline check, version |
| `packages/cli/src/kete/commands.ts` | help text for `source`, `--ref`, `update` |
| `packages/util/test/kete/marketplace.test.ts` | new: client, hash vectors, errors, key never leaked |
| `packages/util/test/kete/skill-{source,lock}.test.ts`, `packages/cli/test/kete/skill.test.ts` | new cases |
| `packages/core/test/kete/` | the generated `SKILL.md` read by core's parser |
| `docs/context/**`, `CHANGELOG.md`, `docs/parity-plan.md` | docs |

## Steps
1. Contract copy, client and `contentHash`, checked against hashes made by the platform's code.
   → `bun test ./test/kete/marketplace.test.ts` in `packages/util/` (AC4, AC8)
2. Source kind and lockfile field. → `skill-source`, `skill-lock` tests in `packages/util/` (AC1, AC6)
3. `add`: turn the response into the flow's `Item`s, with `collect`'s path rules shared, not copied.
   → `bun test ./test/kete/skill.test.ts` in `packages/cli/`, and the core parser test (AC1–AC5, AC9)
4. `update`, `list`, `remove`. → same CLI test (AC6, AC7)
5. Real deps and help. → typecheck and suites in `util` and `cli`, core `test/kete`, lint,
   `upstream:check` (AC8, AC10)
6. End-to-end run on a scratch platform stack, removed afterwards (AC11).
7. Security review, fixes, docs, `verify --base main`.
