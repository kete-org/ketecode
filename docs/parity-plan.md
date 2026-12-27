# Parity plan: Kete Code vs Claude Code and Codex CLI

One plan for every known gap against Claude Code and OpenAI's Codex CLI, merged and ordered.
It extends the competitive program approved on 2026-10-07 (Waves 0–4) with the gaps found on
2026-10-10: the Codex terminal comparison (`docs/tasks/2026-10-10-tui-codex-parity/spec.md`) and a
second Claude Code pass. Items marked *new* are not in the original waves. Approved by the
maintainer on 2026-10-10.

Direction: parity on the daily basics; lead on any model, local and self-hosted, context efficiency
and organization control. Build on OpenCode (CLAUDE.md §4); never copy Claude Code or Codex code or
assets.

Status keys: **done** (merged) · **in flight** (open PR or in progress) · **approved** (spec
approved, not built) · **planned** (in an approved wave, no spec yet) · *new* (proposed here, needs
a spec). Size: S (days), M (a week), L (more).

## Already at parity (no work)
Undo/redo of files and conversation · custom slash commands with arguments · markdown subagents,
including in isolated worktrees · workflows and orchestration · question tool · background shell ·
web search and fetch · image paste · `kete run --format json` with `--continue`/`--fork` · MCP OAuth,
resources and prompts-as-commands · VS Code diff review, editor context and diagnostics · `/init`,
`/review` · external editor · queued prompts and side questions · focus-gated notifications · model
variant cycling · per-message copy · session tabs, fork, resume · auto and manual compaction.

## Done or in flight (Waves 0–1a)
| Item | Status |
|---|---|
| Safe permission defaults and modes (Default/Auto/Ask/Plan) | done (#20, #22) |
| Local OS sandbox | done (#24) |
| Task list (todo) · LSP diagnostics · config hooks | done (#29, #30, #31) |
| Wave 1a follow-ups (sandbox_off policy forms, project hook env, Windows hooks) | in flight (`fix/wave1a-followups`) |
| Automated PR review and GitHub @kete mentions | done (#28; platform #75) |
| Scheduled cloud jobs · admin analytics and spend limits · gateway cloud providers | done (platform #74, #76, #85) |
| Terminal brand: violet, wordmark, animated logo, outlined prompt, prompt at the bottom of home | done (#33) |

## The plan

### Milestone A — Daily driver (Wave 1b + terminal basics)
Goal: nobody moving from Claude Code or Codex misses a basic.

| # | Item | Source | Status | Size | Upstream edits |
|---|---|---|---|---|---|
| A1 | **Status line**: configurable items (directory, branch, permission mode, context %, model + variant, cost, sandbox, balance, todo, local model), `/statusline` picker, setting in the TUI config. One item for Wave 1b's status line and the parity spec's P1 | both | done (#37) | M | 1 (TUI config key) |
| A2 | **Memory**: CLAUDE.md compatibility, `@imports`, nested memory, quick "remember this", auto memory | Claude Code | done (#49, #50) | M | config loader |
| A3 | **Git helpers**: commit message generation, PR creation command | Claude Code | done (#46) | S | none |
| A4 | **`/doctor`**: install, config, auth, provider, MCP, sandbox, terminal checks | Claude Code | done (#45) | S | none |
| A5 | **Session sharing to the portal** (today `/share` exists but hosted sharing is off) | Claude Code | done (#56) | M | none (platform API) |
| A6 | **Prompt history search** (Ctrl+R; rename moves to `<leader>r`) | Codex | done (#38) | S | prompt |
| A7 | **New-session notices and tips**, sharing one notice list with the VS Code panel | Codex + panel | done (#39) | S | none (slot) |
| A8 | **Terminal setup helper** (Shift+Enter newline per terminal) *new* | Claude Code | done (#47) | S | none |
| A9 | **`kete skill` commands**: `add <source>` (git repo, optionally a subfolder or tag; local path; marketplace skills follow in A17), `list`, `remove`, `update`; project `.kete/skills/` by default, `--global`. Shows the skill's files and scripts and asks before installing; pins the exact commit in a lockfile so `update` shows what changed; reuses the sync writer's hash checks and executable-bit stripping; runs nothing at install; org policy can limit sources; synced org skills can't be overwritten | Claude Code + Codex | done (#48) | S–M | none |
| A10 | **Folder trust on first run**: the first time `kete` opens in a folder, ask before loading that project's config, hooks, MCP servers, agents and skills (today only project hooks have a trust prompt) | Claude Code | done (#44) | S–M | config loader |
| A11 | **`/feedback` and `kete bug`**: an issue report with version, OS, config summary and recent logs, all secret-redacted and previewed before sending | Claude Code + Codex | done (#42) | S | none |
| A12 | **Shell completions**: `kete completion zsh/bash/fish/powershell` | Codex | done (#40) | S | none |
| A13 | **Extra working directories**: `--add-dir` and `/add-dir` grant a second folder explicitly under the same permission rules; security tests for path traversal and workspace escape | Claude Code | done (#51) | M | permissions |
| A14 | **What's new after an update**: release notes shown once after an upgrade, and `/release-notes` | Claude Code | done (#41) | S | none |
| A15 | **One first-run setup flow**: sign in to the Kete gateway, add your own API key, or pick a detected local model, in one screen. Starts with a review of today's pieces (local-model offer, sidebar getting started, `kete auth`, `kete login`) | Claude Code + Codex | done (#53) | S–M | small |
| A17 | **Marketplace skills from the CLI**: `kete skill add marketplace:<slug>` (and `list`/`update` for them). **Platform** (`kete-code-platform`): a versioned runtime API over the existing portal marketplace (ADR 0012): `GET /api/v1/marketplace/skills` (search, the org's installs), the item with its versions, and the version's files with sha256 (like `/api/v1/sync/skills/{id}/files`), scoped to the caller's organization and `marketplace.manage`/policy, audited, contract in `docs/contracts/`. **Runtime**: a typed client in `packages/util/src/kete/` that validates responses, plus an A9 source kind that uses the same review, hashes, lockfile (pinned to the version) and policy as git sources. **Status:** platform half in portal PR #112; runtime half built 2026-12-25 (`docs/tasks/2026-12-25-marketplace-skills-cli`); release it only once the API is on | Claude Code | built, not merged (#105; the platform side, ketecode-portal #112, goes first) | M (platform) + S–M (runtime) | none |
| A16 | **Fix the local-build crash**: a git branch with `/` in its name becomes the release channel, which the TUI rejects as a storage folder name; replace `/` with `-` in `packages/script/src/index.ts` | — (bug) | done (#36) | S | 1 (build script) |

### Milestone B — Context and trust (*new*, "Wave 1c")
Goal: lead on context efficiency and safe autonomy, the any-model advantage.

| # | Item | Source | Status | Size | Upstream edits |
|---|---|---|---|---|---|
| B1 | **Load MCP tools only when needed**: send tool names, fetch schemas on demand (tool search) | Claude Code | done upstream (v2.1.4 Code Mode: MCP tools default to `codemode`, sent as one `execute` tool plus a catalog of about 2,000 tokens with `search` for the rest; `packages/core/src/tool.ts`, `codemode/catalog.ts`) | — | none |
| B2 | **`/context` breakdown**: system prompt, tools, MCP, memory files, messages | Claude Code | done (#75: `/context`, `core/src/kete/context-breakdown.ts`) | — | none |
| B3 | **Prompt caching for Anthropic models**: verify what upstream's provider adapters do; add cache breakpoints if missing (gateway and BYOK) | Claude Code | done upstream (v2.1.4 sync); local gateway check passed 2026-10-29 (4 stable breakpoints across turns); live cache-read check pending a Claude model on the gateway | — | none |
| B4 | **Plan approval**: Plan mode ends with a plan the user approves, then switches to Accept-edits or Default | Claude Code | done (#89: `present_plan`, `core/src/kete/plan-approval.ts`) | M | none (upstream's plan agent unchanged) |
| B5 | **More hook events**: before compaction, subagent stop | Claude Code | done (#86: `PreCompact`, `SubagentStop`) | S | none |
| B6 | **`@`-mention MCP resources** in the prompt | Claude Code | done (#87: terminal UI; docs/mcp-resources.md) | S | autocomplete |
| B7 | **Output styles**: named personas (default, explanatory, learning, reviewer) | Claude Code | done (#88: `kete.outputStyle`, docs/output-styles.md) | S | none (`context` hook) |
| B8 | **Security-review command**, reusing review_v1 | Claude Code | done: `/security-review` (`core/src/kete/git-commands.ts`) runs on the read-only Security agent; review_v1 is job-only, so it isn't reused | — | none |

### Milestone C — Power users (terminal)
| # | Item | Source | Status | Size | Upstream edits |
|---|---|---|---|---|---|
| C1 | **Transcript search** (`<leader>/`, `/find`) and a `/copy` picker (response, single code block, transcript) | Codex | done (#96: `tui/src/kete/transcript-search.tsx`, `copy-picker.tsx`; docs/transcript-search.md) | M | session route, message dialog, keybind default |
| C2 | **Vim mode** for the prompt (check upstream first) | Codex + Claude Code | done (#97: `/vim`, `tui/src/kete/vim.ts`; no upstream vim mode existed; docs/vim-mode.md) | L | prompt, TUI config key, builtin list |
| C3 | **Reasoning effort up/down** (Alt+. / Alt+,), **`/keymap debug`**, **Mermaid** investigation | Codex | done (#94: `variant.next`/`variant.previous`, `/keymap debug`; docs/terminal-keys.md). Mermaid needed nothing: upstream's `merman` plugin already renders flowcharts in the TUI offline (its 80-column test passes) | S | keybind defaults, two hooks in `app.tsx` |

### Milestone D — Team and automation (Wave 2)
| # | Item | Source | Status | Size |
|---|---|---|---|---|
| D1 | GitHub Action | Claude Code | built (2026-12-27; `packages/kete-github-action`) | M |
| D2 | Interactive cloud sessions and remote control of a local session (with Phase 8 P5) | Claude Code | planned (2) | L |
| D3 | SDK as `@ketecode/sdk`, plus Python | Claude Code | built (2026-12-27; `packages/kete-sdk`, `packages/kete-sdk-python`; PyPI needs an account) | M |
| D4 | **Streaming JSON output** from `kete run` (for CI, Harness, SDK) | Claude Code | done (`--format stream-json`, `cli/src/kete/run-stream.ts`; docs/run-output.md) | S |
| D5 | **Local recurring tasks** (`/loop`); cloud schedules already exist | Claude Code | done (`core/src/kete/loop.ts` on upstream's automations, behind `automations`; docs/loop.md) | S |

### Milestone E — Enterprise (Wave 3)
| # | Item | Source | Status | Size |
|---|---|---|---|---|
| E1 | SSO/SCIM | Claude Code | deferred by maintainer (2026-10-10) | L |
| E2 | Proxy and custom CA verified end to end (`docs/network.md`) | Claude Code | **built 2026-12-27** | S |
| E3 | **Local managed-settings file** that users can't override, for offline and self-hosted machines; most restrictive wins with platform policy | Claude Code | built (2026-12-27; docs/managed-settings.md) | M |
| E4 | **Plugin bundles and marketplace browsing** in the CLI (commands, agents, hooks, MCP together), installing from the platform's marketplace and MCP registry; single skills install earlier through A9 | Claude Code | built 2026-12-27 as `kete bundle` and `/bundle` (`docs/bundles.md`, `docs/tasks/2026-10-26-plugin-bundles`); Kete Loom's own manifest next | L |

### Milestone F — Reach (Wave 4)
| # | Item | Source | Status | Size |
|---|---|---|---|---|
| F1 | Browser automation preset (Playwright MCP) | Claude Code | done (`kete mcp add playwright`) | S |
| F2 | IDE pre-apply diff review everywhere; JetBrains Marketplace listing | Claude Code | built 2026-12-27 (docs/tasks/2026-12-27-edit-preview), unreleased | M |
| F3 | Desktop app | Claude Code | in progress (#78, Code and Work modes #93–#102; not released) | L |
| F4 | **Jupyter notebook editing tool** (`notebook`, `core/src/kete/notebook.ts`) | Claude Code | **built 2026-12-27** | S |

## Order of work
One TypeScript agent at a time in the main checkout, so the milestones run in sequence; platform
work (A5, D2, E4's marketplace side) runs alongside.

1. Finish in-flight work: Wave 1a follow-ups, PR #33, release 0.2.7.
2. **Milestone A**: A16 (local-build crash) first, since it blocks testing local builds; then A1 (status
   line), because A4, B2 and the mode label build on it; then A10 (folder trust), a security gap; then
   the rest.
3. **B3 and B1** next (both covered by upstream as of v2.1.4; see the table). Prompt caching is cheap and cuts cost at once; lazy MCP tools is the largest
   context win. Then B2, B4, and the small B items.
4. **Milestone C**, then **D4/D5**, then Wave 2's larger items (D1–D3).
5. **E3, E4**, then Wave 4.

Each item of size M or larger gets a task folder under `docs/tasks/` before it is built; S items follow
CLAUDE.md's small-task rule (no folder, but a focused PR with the reviewer, and the upstream-guard
when upstream files change) (maintainer, 2026-10-13). The maintainer approved this
plan, including every item marked *new*, on 2026-10-10. Specs that follow the recommended options
are pre-approved; ask only on real trade-offs.

## Not planned
Voice mode (Codex F8), Codex's agent Command Center (session tabs cover it), browsing Codex cloud
chats, agents messaging each other as a team (belongs to Phase 6 multi-agent work).
