# Handoff: Marketplace skills from the CLI

<!-- Append only. Each entry: `## <date> <agent>` then done / decisions / open questions. Never rewrite earlier entries. -->

## 2026-12-25 main session
- Built as planned; the flow tests are in their own file, `packages/cli/test/kete/skill-marketplace.test.ts`.
- End to end (AC11): the built binary against the platform branch on a scratch stack, since removed. Signed out,
  no terminal, unsynced policy, sync, add, list, update 1.0.0 -> 1.1.0, `--ref`, unknown skill, offline, remove,
  a platform deny; all 67 catalogue skills installed; the key was only in its own store. Run before the review fixes.
- Security review (fresh reviewer): no critical or high. Fixed with tests: a file named with a long s (U+017F)
  replaced SKILL.md on macOS; the review showed the summary when the instructions had their own description;
  Windows device names. Files are now written with "wx", for git and local skills too.
- Accepted: a repository's lockfile can claim a version its files don't match, as it can for a git commit.
- Not checked: Windows and Linux.
- Don't release before platform PR #112 is merged and `KETE_FLAG_MARKETPLACE` is on.
