# Spec: Plugin bundles and /plugin install (E4)

- Task: `docs/tasks/2026-10-26-plugin-bundles` · Size: large · Created: 2026-10-26
- Status: approved <!-- draft → agreed (medium) / approved (large) → built → closed -->

## Goal
Let a Kete Code user install a whole plugin bundle (skills, agents, commands, hooks and MCP servers that
belong together) with one command, from the terminal (`kete plugin …`) or the TUI (`/plugin`), and keep it
updated and removable as one unit. The first bundle it must install end to end is Kete Loom
(`Kete-org/kete-loom`), from the same Claude-Code-style marketplace that `/plugin` reads in Claude Code.

## Scope
- **Bundle formats (both).**
  - **Kete manifest** (preferred when present): `.kete-plugin/marketplace.json` and `.kete-plugin/plugin.json`,
    schema in `schema/src/kete/plugin.ts` (Effect Schema, validated at the boundary). Same layout and fields
    as Claude Code's where they mean the same thing (name, version, description, author, license, `skills`,
    `agents`, `commands`), but hooks and MCP servers are declared in Kete's own shapes: `hooks` uses the
    `kete.hooks` schema (events, `match`, `timeout`, `network`, `sandbox`; Kete tool names) and `mcp` uses
    `mcp.servers`, so nothing is translated. `${KETE_PLUGIN_ROOT}` names the installed folder.
  - **Claude Code format** (so existing marketplaces work unchanged): `.claude-plugin/marketplace.json` and
    `plugin.json`, with components at the plugin root: `skills/<name>/SKILL.md`, `agents/` (listed paths or
    `agents/*.md`), `commands/*.md`, `hooks/hooks.json` (translated, below), `.mcp.json` / `mcpServers`.
  - A bundle with both manifests is read from `.kete-plugin/` only; the two must agree on name and version
    (a mismatch is refused). Unknown fields are ignored; components Kete Code can't run are reported, never
    dropped silently.
- **Sources.** A marketplace is a git source parsed like `kete skill add` (`owner/repo`, git URL, local
  folder): `kete plugin marketplace add|list|remove`. Fetching reuses `cli/src/kete/skill-flow.ts` (no-shell
  git, no git hooks, no prompts, bounded `collect`, symlink and hard-link refusal). No platform dependency:
  the runtime has no marketplace API to call (docs/platform/sync-v1.md).
- **CLI** (`cli/src/kete/commands.ts`, handler `cli/src/kete/plugin.ts`, marked entry in `cli/src/index.ts`):
  `kete plugin install <plugin>@<marketplace> [--project]`, `list`, `update [name]`, `remove <name>`,
  `marketplace add|list|remove`. Exit codes and `--yes` as `kete skill`.
- **TUI** `/plugin` (feature plugin `tui/src/kete/plugin.tsx`, registered in `tui/src/plugin/builtins.ts`):
  browse a marketplace's plugins, show what each would install, install, update and remove, with the same
  approval screen as the CLI.
- **Where components land** (existing discovery; no new loader): skills → `<scope>/skills/<name>/`, agents →
  `<scope>/agents/<plugin>/<name>.md`, commands → `<scope>/commands/<plugin>/<name>.md`, MCP servers →
  `mcp.servers` in that scope's `kete.json(c)` (edited like `kete mcp add`), hooks → `kete.hooks` in that
  scope's config. Scope is user (`~/.config/kete`, default) or project (`./.kete`, `--project`). Files a
  component needs at run time (hook scripts) go under `<scope>/bundles/<name>/`. Never `<scope>/plugin(s)/`:
  the runtime auto-loads that folder as in-process code plugins (core/src/config/plugin/source-directory.ts).
- **Component formats.** Agent and command Markdown is converted to Kete's frontmatter (core/src/config/plugin/
  agent.ts, command.ts) and validated; fields with no Kete meaning are dropped and listed. An agent in a folder
  (`agents/<name>/AGENT.md`, as Kete Loom ships) installs as `<name>.md`, so its name comes from the folder.
- **Name clashes.** A component whose name is already taken in that scope (the user's own, `kete skill add`'s,
  or another plugin's) is not overwritten: install lists the clashes and stops, unless the user picks
  `--skip-existing` (install the rest) for that run.
- **Hook translation** (Claude Code bundles only; `hooks/hooks.json` → `kete.hooks`): nested `{matcher, hooks: [{type, command}]}` to
  the flat `{command, match, timeout}` list; Claude tool names to Kete's (`Bash`→`shell`,
  `Edit|Write|NotebookEdit`→`edit|write|patch`, `Read`→`read`, `WebFetch|WebSearch`→`webfetch|websearch`);
  `${CLAUDE_PLUGIN_ROOT}` to the installed folder. Events Kete Code lacks and `prompt`/`agent` hook types
  are reported as skipped. Translated hooks keep Kete's defaults (sandboxed; project hooks still need trust).
- **Lock and ownership.** `plugins.lock.json` per scope (like `skills.lock.json` v1): plugin, version,
  marketplace, commit, and every file and config entry it added, so `update` and `remove` touch only what
  the plugin owns and never a user's own edits (a changed file is reported and kept).
- **Approval and policy.** Nothing is written without a yes. The approval lists every component, and every
  hook command and MCP server command or URL in full, marking what runs code. Organization policy
  `plugin.install` gates install and update like `skill.install` (deny wins). Job mode refuses install.
- Module cards to update: cli, config-kete (folder trust), hooks, ui-branding (TUI commands), skills.

## Out of scope
- A platform marketplace or MCP registry (control plane, `kete-code-platform`); only the policy action is
  added now, so the platform can gate installs later.
- Running Claude Code-only components (output styles, LSP servers, `prompt`/`agent` hooks, `userConfig`
  prompts): reported as skipped.
- Code plugins (the `plugins` config key, npm packages) and the existing `/plugins` screen: unchanged.
- Codex and Gemini manifest formats.
- Publishing or signing bundles.

## Acceptance criteria
- [x] AC1: `kete plugin marketplace add Kete-org/kete-loom` then `kete plugin install kete-loom@kete-loom --yes`
  installs Kete Loom at user scope; its skills, agents and commands are available in a fresh session.
- [x] AC2: Kete Loom's four safety hooks are installed as translated `kete.hooks` entries, and in a session
  `git commit --no-verify` is blocked by `block-no-verify` (end-to-end test against a fixture bundle).
- [x] AC3: Without `--yes`, nothing is written until the user approves; the approval text lists every hook
  command and MCP server command or URL verbatim (test asserts the text, and that no file changed on "no").
- [x] AC4: `kete plugin remove kete-loom` removes exactly the files and config entries in the lock, keeps a
  component file the user edited (reported), and leaves the user's own hooks, MCP servers and skills alone.
- [x] AC5: `kete plugin update` installs a new marketplace version and removes components the new version
  dropped; a plugin whose version didn't change is left alone.
- [x] AC6: Fetch refuses symlinks, hard links, files outside the plugin root, `..` or absolute manifest
  paths, and bundles over the size limits (a test for each: workspace escape, path traversal).
- [x] AC7: An organization policy denying `plugin.install` refuses install and update; job mode refuses install.
- [x] AC8: `--project` installs into `./.kete`, changes the folder-trust fingerprint, and the project's hooks
  and MCP servers stay held back until the folder is trusted. (They are ordinary project config, so the existing
  folder-trust tests cover the holding back; here only what is written and where is tested.)
- [x] AC9: The TUI `/bundle` lists a marketplace's plugins, shows the same approval, and installs and removes
  (TUI test with a fixture marketplace).
- [x] AC10: Unsupported components and events are reported as skipped, never silently dropped.
- [x] AC13: No bundle file is written under `<scope>/plugin(s)/`, and an installed bundle loads no code plugin
  (test lists the code plugins before and after install).
- [x] AC14: Kete Loom's agents (`agents/<name>/AGENT.md`) and commands install with their names and validate
  against Kete's agent and command schemas; dropped frontmatter fields are listed.
- [x] AC15: Installing over an existing skill, agent or command of the same name changes nothing and lists the
  clash; with `--skip-existing` the rest installs and the existing one is untouched.
- [x] AC11: A fixture bundle with only a `.kete-plugin/` manifest installs its hooks and MCP servers exactly as
  declared (no translation); one with both manifests is read from `.kete-plugin/`, and a name or version
  mismatch between them is refused. Invalid Kete manifests are rejected with the schema error.
- [ ] AC12 (dropped 2026-12-27: its Claude Code manifest installs completely, a second one would only repeat it): Kete Loom ships a `.kete-plugin/` manifest (separate kete-loom PR, generated by its
  `npm run catalog` and checked by its lint like the Claude one), and `kete plugin install kete-loom@kete-loom`
  reads it.

## Risks and constraints
- **Security:** a bundle can run code through hooks, MCP server commands and command shell interpolation.
  User scope is machine-level and not gated by folder trust, so the install approval is the only gate and
  must show everything verbatim. Reuse skill-flow's fetch hardening instead of a new fetch path.
- **Config:** hooks and MCP entries are written into `kete.json(c)`; a file with comments is refused with a
  snippet to paste, as `kete mcp add` does. The only schema addition is the `plugin.install` policy action.
- **Contracts:** the `kete plugin` CLI, `plugins.lock.json` and the accepted bundle format become contracts
  once released.
- **Upstream edits:** only the marked handler entry in `cli/src/index.ts` and the TUI builtin registration;
  the rest lives in `src/kete/`.
- **Boundaries:** the CLI can't import core (cli/test/import-boundaries.test.ts), so the shared install
  logic lives in `util/src/kete/` (used by the CLI and the TUI), as skill-flow's rules do.
- **Naming:** `/plugins` (code plugins) and `/plugin` (bundles) differ by one letter; the plan should make
  the difference clear in both screens.

## Decisions (maintainer, 2026-10-26)
1. Bundle format: both. A Kete manifest (`.kete-plugin/`, preferred) and Claude Code's, so existing
   marketplaces install unchanged; Kete Loom ships both.
2. Default scope: user (`~/.config/kete`); `--project` for `./.kete`.
3. Hooks: translated (Claude Code bundles) and installed in the first version, each shown in the approval.

Adds to the contracts above: the `.kete-plugin/` manifest schema.

## Changes while building (2026-12-27)
1. **The command is `kete bundle …`, not `kete plugin …`** (and `/bundle` in the TUI). `kete plugin add|list|update|remove`
   already exists for code plugins (npm and git packages), so three of the names above would have meant two things.
   Everything else about the command is as specified; the lock is `bundles.lock.json` and the policy action
   `bundle.install`, to match. Read `kete plugin` above as `kete bundle`.
2. **The OS sandbox can read `<global config>/bundles`.** Hooks run sandboxed and Kete Code's config folder is
   unreadable there, so a bundle's hook scripts couldn't have started. Only that folder, still never writable.
3. **Hooks have a `format: "claude"` field.** Translating names isn't enough: a Claude Code hook reads
   `tool_input.file_path` and friends from stdin, finds nothing in Kete Code's payload, and lets the call through.
   Translated hooks set it (docs/hooks.md). This is a second schema addition.
4. **Agents and commands are named `<bundle>/<name>`** (`kete-loom/architect`, `/kete-loom/commit`). A bare agent name
   would merge with Kete Code's own agents: both have a `code-reviewer`. Skills keep their bare names.
5. **Prose isn't run.** Kete Code runs `` !`…` `` anywhere in a command; Claude Code only after a space or at a line's
   start. Kete Loom's `/commit` has such prose, so translated commands get a space there.
6. **An agent's `tools` limit is kept** as deny rules instead of being dropped, which would have loosened it.
7. **Project scope: hook commands name the bundle by a path relative to the project** (`.kete/bundles/<name>/…`), so the
   config can be committed and folder trust hashes the scripts. Such hooks need Kete Code started in the project's folder.
