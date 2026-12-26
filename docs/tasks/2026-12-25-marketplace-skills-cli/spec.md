# Spec: Marketplace skills from the CLI (A17, runtime half)

- Task: `docs/tasks/2026-12-25-marketplace-skills-cli` · Size: medium · Created: 2026-12-25
- Status: built 2026-12-25 (spec and plan agreed 2026-12-25) <!-- draft → agreed (medium) / approved (large) → built → closed -->

## Goal
A signed-in person can run `kete skill add marketplace:<slug>` and get the same review, hashes,
lockfile and policy checks that git skills have (A9). `list`, `update` and `remove` work on it too.

## Scope
Cards: `roles-skills`, `cli`, `sync` (policy), `account-login` (key).

- **Source:** `marketplace:<slug>` is a third kind in `KeteSkillSource`. The prefix always means the
  marketplace, even if a folder has that name (`./marketplace:x` still reaches the folder). The slug
  must match the contract's pattern before it goes into a URL.
- **Version:** the latest by default. `--ref 1.9.0` pins an exact version, as a full commit does for
  git. `--path` is refused.
- **Client:** `packages/util/src/kete/marketplace.ts`, in the style of `share.ts`: the signed-in
  account's platform and key, no redirects, a timeout, a response size limit, every response
  validated, typed errors with the request id and never the key. It calls the skill and files
  routes only.
- **Integrity:** the slug and version must be the ones asked for. Each file's size and SHA-256 must
  match, and `content_hash` is recomputed over the raw JSON and must match in both responses. This
  catches damaged or mixed-up responses, not a compromised platform.
- **Files:** they go through the same path, count, size and name rules as a git skill. The API
  limits only path length, so the CLI must refuse `..`, absolute paths, a second `SKILL.md` and two
  paths that differ only by case. The executable bit is never set.
- **`SKILL.md` front matter:** the marketplace serves only the body, and the runtime offers the
  model only skills with a `description` (`core/src/skill/instructions.ts:82`). The CLI therefore
  writes `name` (the slug) and `description` (the summary) above the instructions, unless they
  already have a description. None of the 67 published skills has one today.
  The review shows the description that ends up in the file, and a `name` other than the slug is
  refused.
- **Review:** as for git, plus the version, a deprecation notice, and what the publisher declares
  the skill needs (commands, hosts, permissions, secret names).
- **Policy:** the local `skill.install` rule applies with the resource `marketplace:<slug>`. The
  platform's own answer applies too: `denied` and `requires_approval` both refuse, and `--yes`
  doesn't change that.
- **`min_runtime_version`:** a version that needs a newer Kete Code is refused with the version it
  needs. Development builds (`local`) skip this check.
- **`update`:** compares the recorded version with the latest and says so when nothing changed.
  Otherwise it shows the same added/changed/removed review. A pinned skill says it is pinned.
- **Lockfile:** still version 1, with an optional `version` per entry. An older CLI refuses to
  update a marketplace entry, and may drop `version` when it rewrites the file; `update` then
  fetches the latest and compares files.
- **Clear refusals:** not signed in, offline mode, key refused (401), blocked (403), not found or
  marketplace off (404), rate limited (429, with the wait), platform down.
- **Docs:** contract copy in `docs/platform/marketplace-v1.md`, `contracts.md`, the cards,
  `CHANGELOG.md`, the command help, and `docs/parity-plan.md` (A17's row).

No upstream file changes.

## Out of scope
- Searching from the CLI (`kete skill search`): A17 doesn't ask for it, and slugs are visible in
  the portal. The API supports it, so it can be added later.
- Cloud jobs: a job's key gets 403 by contract.
- Installing for a whole organization: that stays in the portal and reaches people through sync.
- Marketplace MCP servers, agents and policy templates; a TUI or editor UI.

## Acceptance criteria
- [x] AC1 `add` installs the latest version under `.kete/skills/<slug>/` (or global) and records
  the source, version and file hashes. `--ref` installs that version.
- [x] AC2 The installed `SKILL.md` parses with core's own parser and has the summary as its
  description, including quotes, colons and newlines.
- [x] AC3 The review shows version, files, scripts, declared needs and deprecation. "No", or no
  terminal without `--yes`, writes nothing.
- [x] AC4 A wrong slug, version, size, SHA-256 or `content_hash`, an invalid or oversized
  response, or an unsafe path is refused and nothing is written.
- [x] AC5 Local `skill.install` deny and ask rules apply; a platform `denied` or
  `requires_approval` refuses even with `--yes`.
- [x] AC6 `update` reports up to date or pinned, shows what changed, and warns about edited files.
  An edited lockfile can't redirect the request or leave the skill's folder.
- [x] AC7 `list` shows the source and version; `remove` works without the network.
- [x] AC8 Each clear refusal above has its own message and exit code (2 refused, 1 failed). The key
  never appears in output, errors or the lockfile, and is sent only to the account's platform.
- [x] AC9 A newer `min_runtime_version` is refused.
- [x] AC10 Existing git and local skill tests pass unchanged. Typecheck, lint, the `util` and `cli`
  suites, core's `test/kete` and `upstream:check` pass.
- [x] AC11 An end-to-end run against the platform branch on a scratch stack installs, lists,
  updates and removes a real catalogue skill.

## Risks and constraints
- **Security:** installs third-party instructions and scripts and uses the account key. A security
  review is required before the PR.
- **Contracts:** `marketplace:<slug>`, the lockfile's `version` and the policy resource become
  contracts once released.
- **Order:** the API isn't live (platform PR #112). This can merge first, since it only answers
  "not found" until then, but it shouldn't be released or announced before the API is on.
