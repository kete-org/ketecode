# Upstream patches

Persistent Kete Code edits to upstream OpenCode files. Every edit to an upstream
source file carries a `kete_change` marker (see CLAUDE.md §4). Files that cannot
hold comments (`.txt` prompts, `.json`) are listed here instead.

Upstream baseline: see `.opencode-version`.

To find every marked edit: `git grep -n kete_change -- packages`.

---

## Rebrand (feature/rebrand)

The product identity lives in one Kete-owned module,
`packages/util/src/kete/brand.ts` (imported as `@opencode/util/kete/brand`).
Upstream files read from it instead of hard-coding "opencode".

### Mechanisms (Kete-owned, no markers needed)

| File                                          | Purpose                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `packages/util/src/kete/brand.ts`             | Names, directory names, config filenames, env prefix, URLs (`urls.*` are `undefined` TODOs until Kete Code has a domain) |
| `packages/util/src/kete/env.ts`               | `KETE_*` → internal `OPENCODE_*` environment bridge (rules in the file header)                                           |
| `packages/cli/src/kete/env-bridge.ts`         | Runs the bridge; first import of the CLI entry point                                                                     |
| `packages/cli/src/kete/updater.ts`            | `Updater` implementation (ADR 0009): public releases only, signed `SHA256SUMS` (pinned Ed25519 key) + archive checksum, no downgrade, atomic swap; package-manager installs are told to use their manager |
| `packages/cli/src/kete/release-verify.ts`, `update-keys.json` | Signature and `SHA256SUMS` verification; the pinned update keys (empty → updates unavailable)          |
| `packages/cli/src/kete/upgrade.ts`            | `upgrade`/`update` handler on top of the Kete updater                                                                    |
| `packages/cli/src/kete/uninstall-disabled.ts` | `uninstall` handler: deletes nothing, prints what to remove (Homebrew/npm commands or the binary path)                   |

**Env bridge.** Upstream reads about 55 `OPENCODE_*` variables directly from
`process.env` in about 22 files. Instead of patching each read, the CLI entry
point runs `KeteEnv.bridge(process.env)` before any other module is evaluated.
In a top-level process it drops every inherited `OPENCODE_*` variable, moves
each `KETE_X` to `OPENCODE_X`, and sets `KETE_ENV_BRIDGED=1`. Child processes
inherit the bridged values. Consequences for future merges:

- New upstream `OPENCODE_X` variables automatically become `KETE_X`. No patch is needed.
- `OPENCODE_*` names are internal plumbing only. User-facing text must name the
  `KETE_*` variable (`KeteEnv.publicName()`).
- A value the runtime hands to a child process must use the `KETE_` name if the
  parent might not be bridged. See `standalone.ts` below.
- Only the CLI entry point (`packages/cli/src/index.ts`) runs the bridge. Other
  hosts that embed `core`/`server` directly (e.g. `packages/desktop`) still read
  `OPENCODE_*` and are not rebranded yet.

### Upstream source edits

**Identity and paths**

| File                                                          | Change                                                                                                                  |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `util/src/global.ts`                                          | XDG directory name `opencode` → `Brand.appDirectory` (`~/.config/kete`, `~/.local/share/kete`, …)                       |
| `util/src/observability/logging.ts`                           | Log filename prefix → `Brand.filePrefix` (`kete-<channel>.log`)                                                         |
| `util/src/observability.ts`, `util/src/observability/otlp.ts` | Default OTEL client/service name → `Brand.cliName` (only sent when the user configures an OTLP endpoint)                |
| `cli/src/database-path.ts`                                    | Database filename prefix → `Brand.filePrefix` (`kete-<channel>.db`)                                                     |
| `core/src/app.ts`                                             | Default app name and User-Agent prefix → `Brand.cliName` (`kete/<channel>/<version>/<client>`, sent to model providers) |

**Config discovery**

| File                                                                | Change                                                                                   |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `core/src/config/discovery.ts`                                      | Config filenames → `Brand.configFiles`; `.opencode` → `Brand.projectDirectory` (`.kete`) |
| `core/src/config.ts`                                                | Default global config write target → `kete.jsonc`                                        |
| `tui/src/util/config-directories.ts`, `tui/src/plugin/discovery.ts` | TUI theme/plugin discovery uses `.kete`                                                  |
| `cli/src/commands/handlers/mcp/add.ts`                              | `kete mcp add` writes to `kete.json[c]` / `.kete/kete.json[c]`                           |
| `core/src/plugin/plan.ts`                                           | Plan-mode scratch directory `~/.opencode/plan` → `~/.kete/plan`                          |

**Entry point, binary, updater**

| File                                   | Change                                                                                                                                                                            |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli/src/index.ts`                     | Imports the env bridge first; the `upgrade` handler and the `Updater` layer are swapped for the Kete-owned verified updater (`kete/upgrade.ts`, `KeteUpdater.layer`), `uninstall` for `kete/uninstall-disabled.ts` (dependency injection at the existing seam) |
| `cli/src/commands/handlers/default.ts` | No update UI in the TUI while `Brand.updatesAvailable` is false (it is `true` since ADR 0009)                                                                                     |
| `cli/src/commands/commands.ts`         | `upgrade`/`uninstall` descriptions name Kete Code (`uninstall`: "not yet available")                                                                                              |
| `cli/script/build.ts`                  | Compiled binary name, `OPENCODE_CLI_NAME` define and `--user-agent` → `Brand.cliName`; `KETE_TARGET` define (the release target `kete upgrade` downloads, e.g. `linux-x64-baseline`) |
| `tui/src/component/dialog-update.tsx`, `tui/test/component/dialog-update.test.tsx` | The update dialog's four "OpenCode" strings → `Brand.displayName` (the test expects "Kete Code") |
| `cli/package.json`                     | **No marker possible (JSON):** `bin.opencode` → `bin.kete`                                                                                                                        |
| `cli/bin/opencode.cjs`                 | npm launcher: runs the `kete` binary; override variable `KETE_BIN_PATH` (the launcher runs before the bridge)                                                                     |
| `cli/src/services/standalone.ts`       | Private-server lease password is handed to the child as `KETE_PASSWORD`, so the bridge in the child always applies it                                                             |

**User-facing text** (help, usage hints, titles, errors)

`cli/src/commands/commands.ts`, `cli/src/server-process.ts`, `cli/src/mini.ts`,
`cli/src/mini-host.ts`, `cli/src/commands/handlers/pair.ts`,
`cli/src/commands/handlers/stats.ts`, `cli/src/services/service-config.ts`,
`cli/src/services/server-connection.ts`, `cli/src/services/update-preflight.tsx`,
`cli/src/acp/translate.ts`, `cli/src/acp/service.ts`, `cli/src/acp/agent.ts`, `cli/src/acp/error.ts`,
`cli/src/config/schema.ts`, `server/src/process.ts`, `server/src/routes.ts`,
`core/src/mcp/client.ts`, `core/src/tool/plugin/webfetch.ts`,
`core/src/tool/plugin/websearch.ts`, `core/src/pty.ts`, `core/src/shell.ts`,
`tui/src/app.tsx`, `tui/src/attention.ts`, `tui/src/logo.ts`,
`tui/src/mini/*` (splash, runtime.lifecycle, footer.permission, footer.prompt),
`tui/src/component/*` (error-component, dialog-pair, terminal-pane, devtools-bar),
`tui/src/feature-plugins/system/stats.tsx`, `tui/src/routes/session/permission.tsx`,
`tui/src/util/*` (error, error-details, presentation).

Notable behaviour changes among these:

- `cli/src/config/schema.ts`: `SchemaURL` is `Brand.urls.configSchema`, which is
  **undefined (TODO)**. New `cli.json` files are written without `$schema`
  (`JSON.stringify` drops the undefined key).
- `tui/src/app.tsx`: the "Open docs" command is hidden while `Brand.urls.docs` is undefined.
- `tui/src/component/error-component.tsx`: "Copy report" copies the plain-text
  report instead of a pre-filled upstream GitHub issue URL.
- `core/src/pty.ts`, `core/src/shell.ts`: agent terminals get `KETE_TERMINAL=1`
  in addition to upstream's `OPENCODE_TERMINAL=1`.
- `core/src/tool/plugin/webfetch.ts`: User-Agent `…KeteCode-User/1.0` (no URL);
  the Cloudflare-challenge retry sends `kete`.
- `tui/src/logo.ts`: the left half of the wordmark reads "kete" (placeholder
  art); the small mark is a "k". Mono splash mark is `[K]`.

**Template-literal markers.** In `core/src/oauth/page.ts`, strings inside the
HTML/JS templates can't carry inline comments without leaking them into the
page, so each affected function (`renderCard`, `renderDocument`,
`bootstrapScript`) is wrapped in a `kete_change start` / `end` block. The upstream SVG wordmark
constant is no longer rendered; a text wordmark (`Brand.displayName`) is shown.

**Prompt files (no marker possible, `.txt`).** First-line identity changed from
OpenCode to Kete Code:

- `core/src/session/runner/prompt/system.txt`
- `core/src/plugin/system-prompt/gpt.txt`
- `core/src/plugin/system-prompt/gpt-astra.txt`
- `core/src/plugin/system-prompt/kimi.txt`
- `core/src/plugin/system-prompt/meta.txt` (also the section heading "Tool Use - Kete Code Specifics")
- `core/src/plugin/system-prompt/trinity.txt`
- `core/src/plugin/command/initialize.txt`: "Kete Code sessions" and `kete.json`

### Built-in skills (feature/kete-skill)

Upstream's built-in `opencode` skill teaches OpenCode's config paths, commands and
docs, and its `report` skill files GitHub issues. Both would mislead the model
after the rebrand, so a Kete-owned plugin replaces them instead of editing
upstream's markdown (which therefore never conflicts on sync):

| File                            | Purpose                                                                                                                                                                                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/kete/skill.ts`        | Removes the `opencode` and `report` skills and adds `kete` ("Kete Code") and a Kete `report`; re-registers the inherited `opencode` tool namespace with a Kete description (the namespace ID is part of the tool API and stays) |
| `core/src/kete/skill/kete.md`   | Kete facts (paths, `KETE_*`, commands, differences) plus a name-mapping table for using OpenCode's V2 docs as the upstream reference                                                                                            |
| `core/src/kete/skill/report.md` | Drafts bug reports; never files them in OpenCode's repository; publishes only to `Brand.urls.issues` once it exists                                                                                                             |

Upstream edit: `core/src/plugin/internal.ts` registers `KeteSkillPlugin.Plugin`
last in the `pre` list, after `SkillPlugin` and `OpenCodeTools` whose output it
replaces. Keep it after both when upstream reorders that list.

### Hosted defaults (feature/disable-zen-default)

Upstream force-enables the `opencode` (Zen) provider with the shared "public" key
when the user has no credentials, so prompts go to opencode.ai without an explicit
choice, and it promotes Zen and Go in login and onboarding. Kete Code keeps both
available only through an explicit opt-in (`kete auth login`, an API key in the
environment, or a `providers.opencode` config entry).

| File                      | Purpose                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------- |
| `core/src/kete/hosted.ts` | Switches for inherited hosted-service defaults: `anonymousOpencodeZen = false`, with the opt-in paths |

**Upstream source edits**

| File                                         | Change                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------- |
| `core/src/plugin/provider/opencode.ts`       | The anonymous auto-enable is gated on `KeteHosted.anonymousOpencodeZen`           |
| `cli/src/commands/handlers/auth/login.ts`    | Zen and Go are not listed first, and Zen has no "recommended" hint                |
| `cli/src/commands/handlers/auth/shared.ts`   | Go is not sorted first; the server's provider order is kept                       |
| `tui/src/component/dialog-integration.tsx`   | The connect dialog does not promote Zen or Go                                     |
| `tui/src/feature-plugins/sidebar/footer.tsx` | No "includes free models" onboarding; the footer asks to connect a model provider |

**Upstream test edits.** `core/test/plugin/provider-opencode.test.ts` (anonymous access
is off by default), `cli/test/auth.test.ts` (provider order),
`tui/test/cli/cmd/tui/integration-options.test.ts` (dialog order) and
`tui/test/feature-plugins/sidebar-footer.test.tsx` (footer text). The default itself
is pinned by `core/test/kete/hosted.test.ts`.

When syncing, review new upstream features for other opencode.ai endpoints,
telemetry or providers enabled by default, and add a switch to `hosted.ts`.

### Gateway client (feature/kete-gateway)

The `kete` provider offers the models a Kete Model Gateway allows, each on its native
gateway route (ADR 0004). It is a Kete-owned plugin, `core/src/kete/gateway.ts`.

Upstream edit: `core/src/plugin/internal.ts` registers `KeteGateway.Plugin` in the `pre`
list after the catalog (`ModelsDevPlugin`) and provider plugins, because gateway models
copy their source provider's catalog definitions. Keep it after both when upstream
reorders that list.

### Session budget (feature/session-budget)

`kete.budget.session` (USD) pauses a session before its next model request once its
recorded cost reaches the budget, using the `budget` permission. Approving allows another
budget-sized amount. The logic is Kete-owned: `core/src/kete/budget.ts` (the check),
`core/src/kete/budget-rule.ts` (a plugin that adds a `budget: ask` rule to every built-in
agent, because `build` starts with an `*` allow rule that would otherwise approve `budget`
silently), and the config schema `schema/src/config/kete.ts`.

| File                                    | Change                                                                                                                                  |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `schema/src/config.ts`                  | Adds the `kete` section (`ConfigKete.Info`)                                                                                             |
| `core/src/config/normalize.ts`          | Passes the `kete` section through normalization (unlisted top-level keys are dropped)                                                   |
| `core/src/plugin/internal.ts`           | Registers `KeteBudgetRule.Plugin` after `AgentPlugin` and before the `post` config plugins, so configuration rules still win            |
| `core/src/session/runner/llm.ts`        | Builds the checker in the runner layer, adds its `Config` and `Permission` nodes, and calls it in `runStep` before the step-limit check |
| `protocol/openapi.json`                 | **Generated (no marker possible):** the `kete` config section. Regenerate with `bun run generate` in `packages/protocol`                |
| `client/src/promise/generated/types.ts` | **Generated (no marker possible):** the `kete` config type. Regenerate with `bun run generate` in `packages/client`                     |

On sync, keep the check in `runStep` at the step boundary, before the model request is
prepared; it must stay inside the step loop so retries and compaction don't bypass it. If
upstream adds a top-level config key list elsewhere, `kete` must be in it too.

### Credit balance (feature/kete-balance)

With a platform URL, the gateway provider polls `GET /api/v1/me` every minute and
publishes the balance as the `kete` integration's metadata (`balance_micros`,
`currency`, `organization`). A Kete-owned TUI plugin, `tui/src/kete/balance.tsx`, shows
it in the session sidebar and warns when credit is low or used up.

| File                               | Change                                                                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin/src/effect/integration.ts` | `IntegrationRef` gains `metadata?` (type only): core already stores and publishes integration metadata, but the plugin-facing type hid it |
| `tui/src/plugin/builtins.ts`       | Registers `KeteBalance` after `SidebarContext`, so the balance appears under the session's context and cost                               |

### Web UI branding (feature/rebrand-web-ui)

The web UI (`packages/app`: the chat the CLI serves, also shown in the VS Code extension)
reads "Kete Code". Text is rebranded at runtime so upstream's ~66 locale files stay untouched:
`app/src/kete/brand-text.ts` rewrites every dictionary when it loads. It keeps what really
is OpenCode's (OpenCode Zen/Go/Console/Free, opencode.ai links, the `OPENCODE_*` variables the
runtime passes to scripts) and replaces two statements a word swap would make false (the
trademark notice, and "includes free models"). `app/src/kete/wordmark.tsx` is a placeholder
wordmark until Kete Code has a designed logo.

| File                                                                                                                     | Change                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `app/src/runtime/i18n/language.tsx`                                                                                      | `brandDictionary` applied to the base and loaded dictionaries                                    |
| `app/index.html`                                                                                                         | Title "Kete Code"; placeholder SVG favicon                                                       |
| `app/src/servers/connect/screen.tsx`                                                 | Kete wordmark in place of OpenCode's; `kete pair` in the pairing hint (`new-session/wordmark.tsx` is upstream's since v2.2.5) |
| `app/src/shell/titlebar/windows-menu.tsx`                                                                                | Desktop menu heading                                                                             |
| `app/src/settings/about/about.tsx`                                                                                       | The opencode.ai website link is shown only once `Brand.urls.docs` exists                         |
| `app/vite.config.ts`, `app/src/entry.tsx`                                                                                | About shows the Kete release version (`OPENCODE_VERSION` from the release build)                 |
| `app/src/providers/catalog/order.ts`, `app/src/providers/connect/dialog.tsx`, `app/src/settings/providers/providers.tsx` | OpenCode Go/Zen listed after the other popular providers, without a "Recommended" tag (ADR 0003) |
| `app/src/kete/provider-order.test.ts` (Kete-owned)                                                                       | Asserts the new order (moved here when upstream dropped `order.test.ts` in v2.1.4)               |

Not yet rebranded: the PWA/app icons (`packages/desktop/icons`, raster), which need the
designed logo. About keeps OpenCode's colophon and credits, as attribution.

### Account sign-in (feature/kete-login)

`kete login` signs in to a Kete Code account through the platform's browser flow
(`docs/platform/cli-login-v1.md`), `kete logout` revokes and forgets the key, and
`kete whoami` shows the account. `kete auth` stays upstream's command for model
provider keys; both `--help` texts point at the other.

| File                                   | Purpose                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `util/src/kete/secret-store.ts`        | OS credential stores through OS tools (macOS `security`, Linux `secret-tool`, Windows PowerShell + Credential Manager), file fallback |
| `util/src/kete/account.ts`             | `account.json` (non-secret details) plus the key's store; shared by the CLI and core, since the CLI may not import core               |
| `cli/src/kete/cli-login.ts`            | PKCE, the 127.0.0.1 callback listener, and the `/api/v1/cli/*` calls                                                                  |
| `cli/src/kete/account-flow.ts`         | The login, logout and whoami flows over injected I/O                                                                                  |
| `cli/src/kete/{commands,login,logout,whoami,account-io}.ts` | Command specs and handlers                                                                                       |
| `core/src/kete/gateway.ts`             | A signed-in account's gateway URL, key and platform URL take precedence over hand configuration                                        |
| `util/src/kete/brand.ts`               | `urls.platform` (undefined until Kete Code has a production platform URL)                                                              |

**Upstream source edits**

| File                           | Change                                                                                       |
| ------------------------------ | -------------------------------------------------------------------------------------------- |
| `cli/src/commands/commands.ts` | Imports and spreads `KeteCommands.specs`; the `auth` description points to `kete login`     |
| `cli/src/index.ts`             | Handler map entries for `login`, `logout` and `whoami`                                      |

Upstream test edit: `cli/test/auth.test.ts` expects the new `auth` description.

When syncing, check that upstream has not added its own top-level `login`, `logout` or
`whoami` command; the spread would then produce a duplicate.

### VS Code extension (feature/vscode-extension)

The extension bundles `kete` per platform and runs its own `kete serve --stdio` on 127.0.0.1, a
random port and a per-session password (`packages/kete-vscode`, Kete-owned). The server gains
Host/Origin checks, and the web UI gains a bridge to the editor that does nothing outside the
extension's frame.

| File                                                 | Purpose                                                                                                         |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `server/src/kete/local-guard.ts`                     | Rejects a `Host` that isn't an IP literal, `localhost`, the bound name or `KETE_SERVER_ALLOWED_HOSTS` (DNS rebinding), and an `Origin` that isn't the server's own, `--cors`, or the desktop app's schemes |
| `app/src/kete/vscode-host.tsx`, `vscode-messages.ts` | Opens the workspace folder, adds editor context to the prompt, and asks the extension to open diffs            |
| `cli/src/kete/{commands,account-flow,whoami}.ts`     | `kete whoami --format json` (local state only) for the extension's account display                             |

**Upstream source edits**

| File                                                    | Change                                                                                             |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `server/src/process.ts`                                 | `KeteLocalGuard.middleware` wraps the served app, outside CORS and auth                           |
| `app/src/app.tsx`                                       | Mounts `KeteVSCodeShell` in the router root                                                        |
| `app/src/session/route.tsx`, `app/src/new-session/route.tsx` | Mount `KeteVSCodeBridge` inside the composer providers                                        |
| `gui-plugins/src/review/panel.tsx`                      | Selecting a file in the review panel also dispatches `kete:open-diff` (`gui-plugins/src/kete/contract.ts`; extensions import each other only through a contract); `KeteVSCodeShell` listens and calls `openDiff`. Upstream moved the review into `gui-extensions` in v2.0.22 (renamed `gui-plugins` in v2.2), which cannot import the app, hence the window event |
| `gui-plugins/package.json`                              | Exports `./kete/open-diff` (the file `src/kete/contract.ts`) so the app imports the event name instead of repeating it |

**Behaviour change.** Upstream accepted cross-origin requests from any `http://localhost:*` or
`127.0.0.1:*` page and from `https://*.opencode.ai` (still password-protected). Kete Code accepts
only the server's own origin and origins passed with `--cors`; run the web UI's dev server with
`--cors http://localhost:<port>`. Upstream test edit: `server/test/process.test.ts` passes
`http://localhost:3000` with `cors` and expects 403 for an untrusted origin.

### Branding cleanup and provider attribution (chore/branding-cleanup)

| File                                   | Purpose                                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `util/src/kete/brand.ts`               | `urls.website` (undefined until Kete Code has a site) and `attribution` (the values sent to providers)    |
| `util/src/kete/wordmark.ts`            | The Kete Code logo (the mark beside the name) as a self-contained SVG; its bars equal `app/src/kete/mark.tsx`'s `MARK_RECTS` (`core/test/kete/oauth-page.test.ts`) |
| `tui/src/kete/mark.tsx`                | The mark as half-block pixel art (`KeteMark`), the "Kete Code" block wordmark (`KeteWordmark`), the logo's light sweep (`createSweep`, `sweepLevel`; off when `animations` is false) and `KeteLogo`: mark and wordmark at ≥ 56×12, the wordmark alone at ≥ 44 columns, upstream's compact `Logo` below that |
| `core/src/kete/attribution.ts`         | Replaces upstream's OpenCode attribution header values with Kete Code's (below)                           |
| `tui/src/kete/theme.ts`, `theme.json`  | The default theme is `kete`; `opencode` is an alias. `theme.json` is upstream's `assets/v2/opencode.json` with the brand violet as the interactive hue and first categorical hue (#6E47F5 light, #A38CFA dark; dark accent purple, not blue); regenerate it when an upstream sync changes that asset |

**Upstream source edits**

| File                                                        | Change                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `core/src/oauth/page.ts`                                    | Renders the Kete logo; OpenCode's unused SVG wordmark removed. The card's top edge uses `--oc-brand`, Kete Code's violet (#6E47F5 light, #A38CFA dark); the logo's name and ink bars use the strong text colour |
| `tui/src/routes/home.tsx`                                   | The home screen's `Logo` is `KeteLogo` (`tui/src/kete/mark.tsx`), which falls back to upstream's `Logo` on narrow terminals (one import line); the flexible spacer below the prompt moves above it, so the prompt sits at the bottom as on the session screen |
| `core/src/plugin/internal.ts`                               | Registers `KeteAttribution.Plugin` after the provider plugins (next to `KeteGateway`)                 |
| `tui/src/theme/index.ts`                                    | Registers the default theme under `kete` as well as `opencode`, loading its colours from `kete/theme.json` |
| `tui/src/context/theme.tsx`, `tui/src/mini/theme.ts`, `tui/src/component/dialog-config.tsx` | Default and fallback `kete`; a configured or saved `opencode` maps to `kete` (unless a custom theme is named `opencode`) |
| `tui/src/component/dialog-theme-list.tsx`                   | The picker hides the `opencode` alias                                                                  |
| `cli/src/commands/handlers/stats.ts`                        | The footer shows `Brand.urls.website` instead of `opencode.ai`, and is omitted until the site exists   |
| `ui/src/theme/default-themes.ts`, `ui/src/theme/context.tsx` | The default web theme (`oc-2`) is `ui/src/theme/kete/theme.ts`: upstream's `oc-2.json` with violet as its primary, interactive and v2 accent colours, named "Kete Code". `oc-2.json` itself is untouched |
| `core/src/worktree.ts`                                      | The worktree setup script (`commands.start`) also gets `KETE_WORKTREE_BASE` and `KETE_WORKTREE_PATH`; the `OPENCODE_` names stay for existing scripts. The web UI's hints show the Kete names (`app/src/kete/brand-text.ts`) |

**Provider attribution.** Upstream's provider plugins stay untouched. `KeteAttribution` runs after
them and replaces only their exact default values, so a value a user configured is kept. The
documentation checked for each provider:

| Provider (plugin) | Header | Upstream | Kete Code | Notes |
| --- | --- | --- | --- | --- |
| OpenRouter, Vercel, Kilo, LLM Gateway, ZenMux, NVIDIA | `HTTP-Referer` | `https://opencode.ai/` | `Brand.urls.website`; **not sent** while undefined | Optional app attribution, no registration. Without a referer OpenRouter lists no app page; requests are unaffected |
| same | `X-Title` | `opencode` | `Kete Code` | Display name (OpenRouter, Vercel, ZenMux); undocumented for Kilo and LLM Gateway |
| LLM Gateway | `X-Source` | `opencode` | the website's host; **not sent** while undefined | Documented source header; a malformed value fails the request with 400, so only a plain host is ever sent. Without it LLM Gateway uses the User-Agent (`kete/…`) |
| NVIDIA | `X-BILLING-INVOKE-ORIGIN` | `OpenCode` | `KeteCode` | Not officially documented; used as a free-form app-origin value by many clients. A user-set value still wins |
| Cerebras | `X-Cerebras-3rd-Party-Integration` | `opencode` | `kete-code` | "Track integration usage and provide better support"; self-chosen values, no registration |

**Deliberately unchanged, and why**

- **OpenAI `originator: "opencode"`** (`plugin/provider/openai.ts`, ChatGPT sign-in). The ChatGPT
  backend's behaviour depends on the originator (available models and context limits; reports of
  "model not found" for unfamiliar values). `opencode` is the value this flow is known to work with.
  Change it only after testing a Kete value against the live backend with a ChatGPT account.
- **`x-opencode-project`, `x-opencode-session`, `x-opencode-client`** (`session/model-request.ts`).
  The Kete Model Gateway forwards only `content-type`, `accept`, `user-agent` and provider version
  headers (kete-code-platform `apps/gateway/src/config/providers.ts`), so these reach a provider
  only with the user's own key. The client value is already `kete` (from Brand). Renaming them is an
  upstream protocol change; revisit if a provider starts showing them.
- **MCP OAuth client identity** (`mcp/oauth.ts`: `CLIENT_METADATA_URL =
  https://opencode.ai/oauth/opencode/client.json`, `client_uri: https://opencode.ai`). Servers that
  support client ID metadata documents identify the client from that URL, so a consent screen may
  name OpenCode. Changing it needs a Kete-hosted client metadata document on Kete's own domain;
  pointing at a URL Kete doesn't serve would break MCP sign-in.
- **Model catalog** (`models-dev.ts`: `https://models.opencode.ai`, with a bundled snapshot as
  fallback). A functional data source, not attribution. Mirroring it is a separate decision.

**Remaining "OpenCode"/"opencode" strings** (the audit's search, repeated after these changes) that
a user could see or that leave the machine:

| Where | Why it stays |
| --- | --- |
| `cli/src/services/updater.ts`, `cli/src/commands/handlers/{upgrade,uninstall}.ts` | Unreachable: `upgrade` maps to `kete/upgrade.ts`, `uninstall` to `kete/uninstall-disabled.ts`, and the `Updater` service is `KeteUpdater.layer` (`dialog-update.tsx`'s strings are branded since ADR 0009) |
| `core/src/plugin/provider/opencode.ts` ("OpenCode Web Search", Console errors) | Names OpenCode's own hosted services, which are opt-in (ADR 0003) |
| `core/src/tool/plugin/opencode.ts`, `core/src/plugin/skill.ts`, `plugin/skill/{opencode,report}.md` | Replaced at runtime by `kete/skill.ts` (namespace text and skills) |
| `core/src/kete/skill/kete.md` | Deliberately points the model at OpenCode's V2 docs as the upstream reference, with a name mapping |
| `core/src/v1/config/config.ts` | Descriptions in the V1 config schema (links to OpenCode's V1 docs); not shown in the CLI or TUI |
| `core/src/mcp/client.ts` (`_meta: { "ai.opencode/sessionID" }`) | Protocol metadata key sent to MCP servers; renaming would be an upstream protocol change |
| `cli/src/services/retained-image.ts` | Recognises upstream's Windows install path, so an OpenCode install isn't mistaken for Kete's |
| `tui/src/theme/assets/*.json` (`$schema`) | Bundled data, never displayed |
| `tui/src/context/keymap.tsx` (`command.opencode`), plugin/package IDs, `OPENCODE_*` | Internal identifiers (CLAUDE.md §5) |
| Items listed above as deliberately unchanged | See above |

### Platform-managed agents (feature/agent-sync)

Agents the organization manages on the platform are synced from `GET /api/v1/sync`
(`docs/platform/sync-v1.md`) and loaded after the config agents.

| File                                          | Purpose                                                                                         |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `util/src/kete/sync/{contract,client,cache,sync}.ts` | The v1 schemas, the request with If-None-Match, the per-organization cache (atomic writes), one sync. In `util` because the CLI may not import core |
| `core/src/kete/sync/plugin.ts`                | Loads the cache, syncs at startup and every 5 minutes, maps managed agents, adds the gateway's agent headers (`session` `model.request` hook) |
| `cli/src/kete/sync.ts`, `cli/src/kete/account-flow.ts` | `kete sync`; `kete login` syncs once; `kete logout` removes the organization's cache   |

**Upstream source edits**

| File                               | Change                                                                                          |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- |
| `core/src/plugin/internal.ts`      | Registers `KeteAgentSync.Plugin` in `post` right after `ConfigSkillPlugin` (so also after `ConfigAgentPlugin` and `ConfigCompatibilityPlugin`): a managed agent or skill replaces a local one with the same slug |
| `core/src/config/plugin/agent.ts`  | Exports `expandPermissions`, so managed agents get the local global rules expanded exactly as local agents do |
| `cli/src/index.ts`                 | Handler for `sync`                                                                               |

**Gateway agent errors (feature/agent-request-tagging), no upstream edits.** The same plugin
handles the gateway's agent errors through `session` hooks scoped to the `kete` provider:
`http.response` recognises `x-kete-error-code` (`kete_agent_budget_exceeded`,
`kete_agent_paused`, `kete_agent_not_found`, `kete_agent_model_not_allowed`), replaces only the
error body's `message` with Kete's text, adds `x-should-retry: false`, and for the three 403 codes
starts one (debounced) sync; the `retry` hook vetoes retries. The UIs show the error message, so
no client changes. When syncing upstream: check that `x-should-retry` is still honoured
(`session/runner/retry.ts`) and that the executor still reads `error.message` from JSON error bodies.

**Skills and MCP servers (feature/skill-mcp-sync), no further upstream edits.** Sync v1's `skills`
and `mcp_servers` are handled by the same plugin: skill files are written to
`<config>/managed/<org>/skills/<slug>/` (`util/src/kete/sync/skills.ts`: SHA-256 verified,
re-downloaded only when changed, paths confined to the skill folder, scripts never executable)
and registered with `ctx.skill.transform`; servers are registered with `ctx.mcp.transform`
(`core/src/kete/sync/mcp.ts`, statuses in `util/src/kete/sync/mcp-status.ts`): stdio servers stay
disabled until `kete sync --approve <key>` approves their exact command
(`util/src/kete/sync/approvals.ts`), `api_key`/`service_account` servers stay disabled until the
contract says how a key is sent, and SSE servers are registered with a warning (the MCP client
speaks Streamable HTTP only). Agents that aren't managed get `ask` for a managed server's tools
their own rules would allow silently; denials are never loosened.

When syncing upstream: keep `KeteAgentSync.Plugin` after `ConfigAgentPlugin` and `ConfigSkillPlugin`, and check that the
contract's permission actions still match the runtime's tool names (`shell`, `edit`, …; MCP tools as
`<server>_<tool>`, `McpTool.name`).

### Permission modes (feature/vscode-permission-modes)

`core/src/kete/permission-mode.ts` asks before edits, shell commands and web fetches in sessions whose
metadata has `kete.permissionMode: "ask"` (subagent sessions inherit it); sessions without the key use
`KETE_PERMISSION_MODE`. It runs on the `permission` `evaluate` hook, which the permission service only
reaches when nothing denied the request, and only turns `allow` into `ask`.

| File                          | Change                                                                   |
| ----------------------------- | ------------------------------------------------------------------------ |
| `core/src/plugin/internal.ts` | Registers `KetePermissionMode.Plugin` in `pre`, after `KeteBudgetRule` |

When syncing upstream: check that `Permission` still returns `deny` before triggering the `evaluate`
hook (`test/kete/permission-mode-service.test.ts`), and that the tool actions are still `edit`, `shell`,
`webfetch` and `websearch`. The modes were extended by "Safe defaults and permission modes" below.

### Safe defaults and permission modes (feature/safe-defaults-modes)

Upstream's default agent allows every action (`"*": allow`). `core/src/kete/permission-mode.ts` now
layers Kete Code's safe defaults on the same `evaluate` hook instead of editing
`schema/src/agent.ts`: when an allowed request's only matching rule is that catch-all, the
session's mode (`default`, `accept-edits`, `auto`, `ask`, `plan`; shared list in
`util/src/kete/permission-mode.ts`) decides whether it still asks. Shell commands are classified by
`core/src/kete/shell-risk.ts` (read / build / other / high). Explicit rules (agent, config, session,
saved "always" approvals) are kept except in `ask` and `plan` modes. It still only tightens, and
unattended families keep their own policy. User guide: `docs/permissions.md`.

| File                                         | Change                                                                                                                  |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `cli/src/commands/commands.ts`               | `--permission-mode <mode>` flag; `--auto` describes the `auto` mode; `--dangerously-skip-permissions` is documented (no longer hidden) |
| `cli/src/commands/handlers/default.ts`, `run.ts` | `--auto` → `auto` mode (`kete/permission-mode.ts`'s `fromFlags`); only `--dangerously-skip-permissions`/`--yolo` make the client approve everything |
| `cli/src/run/run.ts`                         | `RunCommandInput.permissionMode`; sets it on the session before the first prompt                                        |
| `tui/src/context/args.tsx`                   | `Args.permissionMode`                                                                                                    |
| `tui/src/app.tsx`                            | Calls `useKetePermissionModeCommands()` (cycle command, `/mode`, resumed-session mode)                                  |
| `tui/src/config/keybind.ts`                  | `permission.mode.cycle` bound to `<leader>p`                                                                             |
| `tui/src/component/prompt/index.tsx`         | New sessions are created with the mode's metadata; the status row gets the mode. The prompt has a full rounded outline in the agent's colour instead of upstream's left bar and half-block cap (the placeholder is one column narrower for the right edge)                                         |
| `tui/src/component/prompt/metadata.tsx`      | Shows the session's permission mode (not for Default); the client-side bypass's label is now `auto-accept`              |
| `core/src/tool/plugin/shell.ts`              | Passes the whole command line as `metadata.command` (the defaults' `cd` check); `save` is empty — no "Always allow" — when a command is high-risk or runs anything (`KeteShellRisk.saveable`) |
| `core/src/tool/plugin/webfetch.ts`           | `save` is the URL's origin (`kete/web-host.ts`) instead of `*`, so "Always allow" covers one site; fetches with `redirect: "manual"` and follows redirects in `kete/web-redirect.ts`, asking before a hop to another origin |
| `core/src/shell/parse.ts`                    | Both scanners add `KeteShellDirectory.implicit*` directories for a `cd`/`pushd` (POSIX, and PowerShell `Set-Location`) with no or an unknown target — `-`, `+N`, `~user`, variables, globs, brace expansion, `CDPATH` — (home, or the filesystem root), so `external_directory` asks |
| `core/test/tool-webfetch.test.ts`            | Expects the per-origin `save`                                                                                           |
| `core/src/plugin/internal.ts`                | Comment on the existing `KetePermissionMode.Plugin` line updated                                                        |

When syncing upstream: check that upstream's default agent still starts with `{ action: "*",
resource: "*", effect: "allow" }` (the "catch-all" the safe defaults key on, `catchAll()` in
`permission-mode.ts`) — if upstream adds its own shell or web defaults, revisit; that the shell tool
still asks once per parsed command (`tool/plugin/shell.ts`, `shell/parse.ts`); and that the TUI's
`<leader>p` is still free; that `ShellParse` still excludes `cd` from the asked resources (the
`metadata.command` line check covers it) and that `$((…))` still parses; that the web fetch tool
still asks with the requested URL as its resource.

### Starter role agents (feature/local-role-agents)

`core/src/kete/roles.ts` adds Code Reviewer, QA and Docs Writer (subagents) and Security and DevOps
(primary) when the user is **not** signed in to a Kete organization, mirroring the platform's
built-in agents; signed in, the organization's synced agents decide. Config agents with the same id
still win (they load later).

| File                          | Change                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `core/src/plugin/internal.ts` | Registers `KeteRoles.Plugin` in `pre`, before `KeteBudgetRule` (so they get its rule) |

### Subagent controls (feature/subagent-controls)

`core/src/kete/subagents.ts` adds a subagent timeout (`kete.subagents.timeout`, minutes, default 60)
and a limit on running subagents per session (`kete.subagents.max_concurrent`, default 4), and stops a
session's running subagents when the user stops the session.

| File                                  | Change                                                                                                                                 |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/session/subagent-job.ts`    | `start(recovery, bound?)`: an optional `SubagentJob.Bound` wraps the job's work. Since v2.1.4 the service is global and has no config, so the callers below pass `KeteSubagents.bound` (timeout, worktree note). A cancelled subagent's completion notice is delivered with `resume: false`, so it no longer restarts a parent the user stopped |
| `core/src/config/plugin/command.ts`   | Builds `KeteSubagents.make` and passes `controls.bound` to `subagents.start`, so slash-command subtasks get the timeout too |
| `core/src/tool/plugin/subagent.ts`    | Asks `KeteSubagents.admit` for a place before creating or continuing a child, binds it to the child, and releases it when the call ends (`Effect.scoped`); passes `controls.bound` to `subagents.start` |
| `core/src/plugin/internal.ts`         | Registers `KeteSubagents.Plugin` in `pre`, after `KetePermissionMode`: on `session.execution.interrupted` with reason `user`, stops the session's running subagents |

### Subagent worktrees (feature/subagent-worktrees)

`core/src/kete/worktrees.ts` runs a subagent in its own git worktree on a new branch
`kete/agent-<slug>` when the subagent tool gets `worktree: true`. The worktree is created through the
upstream Worktree service (listed, named and set up like any other) from the parent's last commit;
`core/src/kete/git.ts` runs the git commands the upstream Git service doesn't expose. The finished
subagent's answer ends with the branch and how to merge it (`KeteSubagents.bound`); one that changed
nothing has its worktree and branch removed. The plugin wraps the `git` worktree strategy so a
detached worktree whose commits no ref holds is only removed with force, refuses `session_move`
calls into another session's agent worktree, and removes clean worktrees of deleted sessions.

| File                                 | Change                                                                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `core/src/session.ts`                | `Session.create` accepts a `location` together with `parentID`; an explicit location wins over the parent's (upstream types children as always inheriting it) |
| `core/src/tool/plugin/subagent.ts`   | `worktree` input; asks the `worktree` permission, creates the worktree before the child and creates the child in it, tells the child where it works; refuses to continue a child whose worktree was removed |
| `core/src/plugin/internal.ts`        | Registers `KeteWorktrees.Plugin` in `pre`, after `KeteSubagents`                                                                        |

### Subagent security (fix/subagent-security)

- `core/src/kete/permission-ceiling.ts`: a subagent can't do more than any agent above it. Each
  permission decision for a child session is capped at what every ancestor session's agent would
  get (deny < ask < allow); saved approvals count for ancestors as for the child. Only tightens.
- `core/src/kete/session-move.ts`: the model's `session_move` tool moves only the current session
  or its subagents, asks `external_directory` for a destination outside the repository, and
  explains a refused move into a subagent's worktree.
- `core/src/kete/worktree-name.ts`: a worktree name is one path segment.
- `core/src/kete/subagents.ts` `subtaskCheck`: slash-command subtasks get the nesting-depth limit
  and are refused when the parent's agent is denied `subagent` for that agent.

| File                               | Change                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `core/src/worktree.ts`             | `create` refuses a name that isn't one path segment (`Worktree.OperationError`)                          |
| `core/src/session/move.ts`         | `move` refuses a destination inside another session's subagent worktree (`DestinationUnavailableError`), for the tool, UI and HTTP API alike; depends on `KV` |
| `core/src/config/plugin/command.ts` | Subtasks run `KeteSubagents.subtaskCheck` before creating the child                                     |
| `core/src/plugin/internal.ts`      | `PermissionSaved` in the plugin services; registers `KetePermissionCeiling.Plugin` and `KeteSessionMove.Plugin` after `KeteWorktrees` |

### Unattended runs (feature/unattended-policy)

ADR 0008: a session family marked unattended (session metadata `kete.unattended`, set once at
creation and never removable) never waits on a person: a `permission.evaluate` result of `ask` is
denied unless the run's policy allows it in advance, and a prompt is refused without both a
spending budget and a time limit. The contract, decode and the guards live apart from the plugins
so `session/session.ts` can import them without a cycle:

**Known limitation:** if the root session's row is gone while descendants remain (no current code
path does this: `Session.remove` deletes children first and `create` requires the parent row), the
family stays unattended with its policy, but the time limit is measured from the oldest surviving
member and the budget sums only its subtree. Permissions are unaffected.

**Invariant: every session in the family carries its own copy of `kete.unattended`.** A plain
child already inherits it (`session.ts` `create`'s `metadata: input.metadata ?? parent?.metadata`);
`KeteUnattendedPolicy.inheritMetadata` closes the remaining gap — a caller that supplies its own
`metadata` at creation (a worktree subagent, `kete/worktrees.ts:227`, or any future one) still gets
the parent family's `kete.unattended` forced onto it. `resolve` then only needs to walk `parentID`
upward as a defensive fallback (a session created before this invariant existed): unattended if the
session itself or any resolvable ancestor carries the key, root-most one wins. Critically, a broken
chain (a missing ancestor — `session_v2.parent_id` has no FK, and `session/execution/restart.ts`
treats one as real — or one past 32 hops) **before any session is found** means **interactive**,
not fail-closed: an ordinary session with incomplete ancestry must not be swept into "unattended,
refuse everything". A broken chain **after** a session was found still fails closed, using that
session's value.

| File | Purpose |
| --- | --- |
| `core/src/kete/unattended-policy.ts` | The `kete.unattended` contract (versioned, strict decode), root resolution (fail closed on a decode failure, unknown version, missing ancestor or a chain past 32), `allows` (never `question`/`budget`), and the metadata/permissions guards. No session or permission service imports (type imports only) |
| `core/src/kete/unattended.ts` | Two plugins (below), `limits` (the run's budget/timeout vs. `kete.budget.session`/an explicit `kete.subagents.timeout`), and `check`/`make` for the runner seam |
| `core/src/kete/run-checks.ts` | Replaces `KeteBudget` at the runner seam: an interactive family gets `KeteBudget` unchanged, an unattended family gets `KeteUnattended.check` instead |

**Two evaluate hooks, because hook order is plugin order.** `KeteUnattended.PolicyPlugin`
(`kete.unattended.policy`) runs early, right after `KeteBudgetRule` and before `KetePermissionMode`:
it ignores a saved "always" approval (D3, recomputed the way `permission-ceiling.ts`'s ceiling
ignores them for ancestors), then turns an `ask` the policy allows into `allow`. `KeteUnattended.Plugin`
(`kete.unattended`) runs last in `post`, after `ConfigPolicyPlugin`, so it sees every other hook's
tightening: any `ask` still standing becomes `deny` — it never produces `allow`. `KetePermissionCeiling`'s
`Lookup` gained `policy(sessionID)`, so a subagent's ancestors get the family's policy allows the same
way they already get saved approvals (`core/src/kete/permission-ceiling.ts`).

| File | Change |
| --- | --- |
| `core/src/plugin/internal.ts` | Registers `KeteUnattended.PolicyPlugin` in `pre` after `KeteBudgetRule` and before `KetePermissionMode`; `KeteUnattended.Plugin` in `post`, last (after `ConfigPolicyPlugin`); both IDs added to `guarded` so repository config can't remove them |
| `core/src/session.ts` | `create`'s `metadata` field calls `KeteUnattendedPolicy.inheritMetadata(parent?.metadata, input.metadata)` instead of `input.metadata ?? parent?.metadata`, so a child created with its own metadata still carries the parent family's `kete.unattended` |
| `core/src/session/session.ts` | `setMetadata` keeps the fetched session and calls `KeteUnattendedPolicy.guardMetadata` (refuses adding, changing or dropping `kete.unattended`, D1: as a defect, not a typed error); `setPermissions` calls `guardPermissions` (D2: refuses changing a session's `permissions` while its family is unattended — a `permissions` rule could otherwise widen the run's policy mid-run) |
| `core/src/session/runner/llm.ts` | The existing `kete_change` lines that wired `KeteBudget` now wire `KeteRunChecks` (same shape; no new lines) |

**Audit log (feature/audit-log, ADR 0008).** Every unattended run leaves a local, append-only
`<data dir>/audit/<root session id>.jsonl` (`core/src/kete/audit.ts`; redactor:
`util/src/kete/redact.ts`). D1: the audit hooks are installed from inside
`KeteUnattended.Plugin`'s own effect (`KeteAudit.install(ctx, ...)`, called right after it
registers its late `evaluate` hook) rather than as a separate plugin registered in
`plugin/internal.ts` — hooks run in registration order (`plugin/hooks.ts`), so this still sees the
family's final permission decision, at the cost of riding on `kete.unattended`'s plugin id instead
of its own. **No new upstream edit**: `plugin/internal.ts`'s `pre`/`post` lists and `guarded` set are
unchanged. `run-checks.ts` (already a Kete-owned seam, no upstream edit) calls `KeteAudit`'s `begin`
before `KeteUnattended.check` for an unattended family, refusing the step if the log can't be
written. `kete/audit.ts` only takes a **type-only** import of `kete/unattended.ts` (`Limits`), and
`kete/unattended.ts`'s `Plugin` passes a `stopReason` closure into `KeteAudit.install` rather than a
`KeteUnattended.Lookup` value, so the two modules don't form a runtime import cycle. The per-run
byte cap and the per-root append mutex both live in one process's `WriterState` (in memory, keyed by
root id) — they don't coordinate across multiple `kete serve` processes writing the same root's
file (not expected today: one server per workspace), and a write failure only stops the run after
the failing hook's `Effect.logError` + `sessions.interrupt(root)` complete, so a tool call already
in flight when the failure happens can finish (and go unaudited) before the interrupt takes effect.

When syncing upstream: keep `KeteUnattended.PolicyPlugin` before `KetePermissionMode` and
`KeteUnattended.Plugin` last in `post` — an evaluate hook that loosens must run before every hook that
can tighten, or the late hook's "any ask becomes deny" would deny a policy-allowed request tightened
by something registered after the policy hook. Check that `Permission` still returns `deny` before
triggering `evaluate` (`denied()` in `core/src/permission.ts`, so a rule's `deny` never reaches
either hook) and that session hooks still can't fail (`core/src/plugin/hooks.ts`: only `tool`
`execute.before` may) — if that changes, the required-limit and deadline checks could move from the
runner step (`session/runner/llm.ts`) into a `session` `prompt` hook instead. Also keep `create`'s
`metadata` line forcing `kete.unattended` onto a child's own metadata — dropping it reopens the gap
`inheritMetadata` closes (a child could shed the flag by supplying its own metadata at creation).

### Jobs (feature/job-run)

`kete job run <spec.json>` (ADR 0005) runs a job unattended from a JSON spec file: the CLI creates
its own git worktree and branch with `git worktree add -b` (D1 — never `POST /api/worktree`, so no
project `commands.start` setup script runs outside the job's own policy and audit), starts a
session there with `kete.unattended` metadata, waits for it to finish, and reports the outcome. See
`docs/jobs.md` for the spec, the `--json` result contract, and exit codes.

| File | Purpose |
| --- | --- |
| `schema/src/kete/unattended.ts` | `AllowRule`/`Policy` (moved here from `core/src/kete/unattended-policy.ts`, which now re-exports them — the CLI can't import core, and needs the identical schema to validate a job spec's `policy` field, `cli/test/import-boundaries.test.ts`), the stop-message builders (`refused`, `timeLimit`, `budget`, `auditUnavailable`) and `classify(message)`, shared by the runtime and the CLI so their text and their reading of it never drift apart |
| `core/src/kete/unattended-policy.ts` | Adds `configTarget(action, resources, {globalConfig})`: pure, string-only, whether an `edit` resource or (best-effort) a `shell` command text targets Kete configuration — a `.kete/` path segment, a `kete.json`/`kete.jsonc` filename, or the global config directory |
| `cli/src/kete/job-spec.ts`, `job-git.ts`, `job-run.ts`, `job.ts` | Spec parsing, a timeout-bounded no-shell `git`, the pure run orchestration, and the real handler (Kete-owned, no markers) |

**D2, the config-edit deny.** `core/src/kete/unattended.ts`'s `applyLate` (the last `evaluate` hook,
`KeteUnattended.Plugin`) now checks `KeteUnattendedPolicy.configTarget` **first**, before its
existing "any ask becomes deny": in an unattended family, editing Kete configuration is denied even
when an earlier hook already produced "allow" (from the agent's own rules or the run's policy) —
the only case this whole plugin ever turns an "allow" into "deny", everywhere else it only ever
tightens an "ask". `applyLate` gained a third parameter (`{globalConfig}`, from `Global.Service`,
already yielded in `Plugin`'s effect) — no upstream edit, `unattended.ts` is Kete-owned.

**Only upstream edit:** `cli/src/index.ts`'s `Handlers` map (a `// kete_change start/end` block,
next to the other Kete entries): `job: { run: () => import("./kete/job") }`. It's the only
registration seam for a CLI handler (`Runtime.handlers`/`Runtime.run` read this map directly); no
plugin or config hook reaches it. `cli/src/kete/commands.ts`'s `specs` (already spread into
`commands/commands.ts` by feature/kete-login) gained the `job run` command — no further upstream
edit.

**job-run.ts's import boundary.** `packages/server/test/kete/job-run.test.ts` imports
`cli/src/kete/job-run.ts` directly (a relative path, not a package import) to run it against a real
embedded server with a fake model — this works under `tsgo -b` without adding `packages/cli` to
`server/tsconfig.json`'s `references` (confirmed: `packages/cli` isn't a composite project, and
`tsgo -b` doesn't require a `references` entry for a plain relative import, only for build-order
tracking). To keep that import cheap and side-effect-free from the server's perspective,
`job-run.ts` itself imports only `@opencode/client/promise`, `@opencode/schema/*`, `@opencode/util/*`,
`node:*` and `effect` — never another `cli/src/*` module (not even `job-spec.ts`/`job-git.ts`;
their types are duplicated structurally in `job-run.ts` instead, and `job.ts` wires the real
modules in as `Deps`).

When syncing upstream: check that upstream hasn't added its own top-level `job` command (the
spread in `commands/commands.ts` would then collide) or its own `Handlers.job` entry (same file,
same block).

### Parallel safety (feature/parallel-safety)

- `core/src/kete/stale-write.ts`: a `write` can't overwrite an existing file unless the file still
  matches the version its session last read or wrote (SHA-256 fingerprints from the session's
  reads, writes, edits and patches; files over 5 MiB aren't tracked). Tool hooks only.
- `core/src/kete/subagents.ts`: background subagents recovered after a restart get a timeout
  (`watchRecovered`); `kete.subagents.worktree: "background"` runs background subagents whose agent
  may edit in their own worktree unless the call says otherwise.
- `core/src/kete/worktrees.ts`: an agent-created worktree asks the `shell` permission for the
  project's setup script (`commands.start`) before creating the worktree.

| File                               | Change                                                                                    |
| ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `core/src/tool/plugin/subagent.ts` | Whether to isolate comes from `KeteSubagents.worktree` (the input, else the setting); passes the tool call to `isolate` |
| `core/src/plugin/internal.ts`      | `Project` in the plugin services; registers `KeteStaleWrite.Plugin`                       |

### Workflows (feature/workflows)

`core/src/kete/workflows.ts` adds the `workflow` tool, which runs a workflow configured under
`kete.workflows` (docs/architecture.md §67). Each step runs through the `subagent` tool, so it gets
every subagent check, limit and worktree option. Steps whose earlier steps have finished run at the
same time, up to `kete.subagents.max_concurrent`; a step can use `{{input}}` and earlier answers
(`{{steps.<id>}}`), or continue an earlier step's session (and worktree). Invalid workflows are
refused with every problem listed. The tool is registered only while workflows are configured. The Security
and DevOps starter roles are now `mode: "all"`, so a workflow step (or the default agent) can hand
work to them.

| File                          | Change                                         |
| ----------------------------- | ---------------------------------------------- |
| `core/src/plugin/internal.ts` | Registers `KeteWorkflows.Plugin`               |

### Isolated server tests (chore/isolate-server-tests)

The server's tests start the real runtime, whose Kete plugins read the developer's account and
would sync with and register at their platform. `server/script/kete/isolated-test.ts` runs them
with a throwaway HOME and XDG directories and without credentials in the environment, like
`core/script/test.ts`.

| File                  | Change                                                                          |
| --------------------- | ------------------------------------------------------------------------------- |
| `server/package.json` | **No marker possible (JSON):** `test` runs `script/kete/isolated-test.ts` instead of `bun test --only-failures` (which it passes through) |

### Open source (chore/open-source-readiness, ADR 0010)

| File | Change |
| --- | --- |
| `.github/CODEOWNERS` | `* @magbotta` added; upstream's two owner lines commented out (kept for syncs) |
| `.github/ISSUE_TEMPLATE/config.yml` | Contact links: Kete's private security reporting and support email instead of OpenCode's Discord |
| `.github/ISSUE_TEMPLATE/bug-report.yml` | The version field asks for the Kete Code version (`kete --version`); its `id` is unchanged |
| `.gitignore` | Ignores `docs/status/` (local status reports, never committed) |

Kete's own public-facing files are new and Kete-owned: `.github/README.md`, `SECURITY.md`,
`CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (GitHub shows them instead of upstream's root files, which
stay untouched).

### MCP presets (feature/mcp-presets)

`kete mcp add harness|slack` and `kete mcp presets` (docs/integrations/). The catalogue
(`schema/src/kete/mcp-presets.ts`) expands a preset to an ordinary `mcp.servers` entry plus top-level
`permissions` rules, written into the same file upstream's `kete mcp add` writes; nothing about a
preset is special at runtime. Stored secrets: config holds `{kete-secret:mcp:<name>}` and the runtime
resolves it from the OS secret store when it spawns a local server (`core/src/kete/mcp-secrets.ts`,
`util/src/kete/mcp-secret.ts`; only `mcp:` entries resolve, only to a local server whose name owns the
entry and whose definition matches the fingerprint stored with the secret; such a server runs in
`<data>/mcp-servers/<name>` instead of the project directory). Offline mode skips the presets
(`core/src/kete/offline.ts`, Kete-owned). Slack's OAuth uses upstream's remote-MCP OAuth unchanged with
`oauth.client_id` (PKCE, no secret written).

| File | Change |
| --- | --- |
| `cli/src/commands/commands.ts` | `mcp add` takes `KeteCommands.mcpPresetParams` (`--write`, `--org`, `--project`, `--base-url`, `--client-id`, `--new-key`) and its description mentions presets; `mcp presets` subcommand (`KeteCommands.mcpPresets`) |
| `cli/src/commands/handlers/mcp/add.ts` | A preset name without `--url` or a command routes to `kete/mcp-preset.ts`; preset flags on any other server are an error (`presetInput` helper at the end of the file) |
| `cli/src/index.ts` | `mcp.presets` handler → `kete/mcp-presets-command.ts` |
| `core/src/mcp/client.ts` | Before a local server's spawn, `KeteMcpSecrets.prepare` resolves stored-secret references (refusing a definition the secret wasn't stored for) and picks the `cwd` (upstream's for servers without a secret); marked block + two marked lines + import |

**Sync checklist:** if upstream changes how `McpStdio.make` gets its environment, or adds its own
secret references to MCP config, move the `KeteMcpSecrets.prepare` call with it (both `cwd` and
`environment` must come from it). If upstream adds an
`mcp add` flag named like a preset flag, or a `presets` subcommand, the spread/registration collides.

### Local build channel (fix/local-build-channel)

| File | Change |
| --- | --- |
| `script/package.json` | A `test` script (`bun test test/kete`) for the channel tests; CI runs them (`kete-build.yml`) |
| `script/src/index.ts` | A build without `OPENCODE_CHANNEL` takes its channel from the git branch through `script/src/kete/channel.ts`'s `branchChannel`, which turns `/` (and anything else the TUI's storage folder names reject) into `-` and falls back to `local` for a detached checkout. Before, a local build from `fix/x` crashed the TUI at startup ("Invalid storage segment"). Upstream's own branches are plain names, so their channels are unchanged |

### Status line (feature/status-line)

A configurable row under the prompt (`tui/src/kete/statusline*.ts(x)`, `docs/statusline.md`), set by the
TUI config key `statusline` and edited with `/statusline` (a builtin plugin, so `app.tsx` is untouched).

Departs from the spec, which wanted a `prompt.footer.status` slot claim: a claim sits beside the prompt's
own `directory:branch` label (so it cannot replace it or get a stable width) and the slot input lacks the
prompt-local pending-directory / move / idle state. Hence one small marked edit to the prompt.

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/config/index.tsx` | Import `KeteStatusLineConfig`; `statusline` field on `Info` | config schema; `resolve` passes it through |
| `tui/src/component/prompt/index.tsx` | `<KeteStatusLineRow>` replaces the location `<text>` in the idle `Match`; one line after `PromptInterruptStatus` in the running `Match`; the status line measures itself, so the outer box's `onSizeChange` and `locationWidth` are gone; `locationLabel` / `locationLabelDisplay` and the `abbreviateHome` / `truncateFilePath` imports moved into the status line (deleted here as unused) | the label's inputs are prompt-local |
| `tui/src/plugin/builtins.ts` | Import and list `KeteStatusLine` | builtin plugin list |

The `sandbox-status`, `local-status` and `todo` plugins no longer claim `prompt.footer.status` (their
`home.footer.status` claim is unchanged); those are status line items now. Other `prompt.footer.status`
claims (upstream's side-question indicator, `feature-plugins/prompt/btw.tsx`) still render beside the row.

**Sync checklist:** re-check the prompt's idle and running `Match` blocks and the footer `Slot`s, and
`Info` for the new key. If upstream adds its own configurable status line, compare and drop one.

### Prompt history search (feature/history-search)

Ctrl+R in the focused prompt opens an inline search over prompt history (`tui/src/kete/history-search.ts`,
the pure search and key rule; `tui/src/kete/history-search-bar.tsx`, the controller and bar;
`docs/history-search.md`). The textarea isn't changed while searching, so Esc leaves the draft as it was.
`session.rename`'s default moves from `ctrl+r` to `<leader>shift+r` (maintainer decision, task
`2026-10-10-tui-codex-parity` Q1); `session.redo` keeps `<leader>r`.

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/config/keybind.ts` | Import `RENAME_DEFAULT`/`SEARCH_DEFAULT`; `session.rename`'s default is `RENAME_DEFAULT`; new `prompt.history.search` after `prompt.history.next` | keybind defaults exist only in `Definitions` |
| `tui/src/config/index.tsx` | Import; one line in `resolve` after the `terminal.suspend` block: `keteHistorySearchKeys` drops from search's default any key the user gave rename (unless they set search too) | the rule must run where overrides are merged |
| `tui/src/prompt/history.tsx` | `entries()` on the provider: the history array, read-only | entries are private to the provider's store |
| `tui/src/component/prompt/index.tsx` | Import; a `kete_change start/end` block after the history ↑/↓ layers (controller + a layer targeted at the textarea binding `prompt.history.search`); one condition in the focus effect (the open bar takes focus like a dialog); the bar in a `<Show>` above the textarea | the search must be a prompt-focused layer rendered inside the prompt box; a slot claim can't target the textarea or take focus, and the plugin API has no prompt-history access |

A v1 `tui.json` migration (`cli/src/config/migrate.ts`) copies only keys the user wrote, so migrated
configs don't pin rename to v1's `ctrl+r` default (`cli/test/kete/history-search-migrate.test.ts`).
Upstream's keybind docs (`packages/web/src/content/docs/*/keybinds.mdx`, `services/www/.../keybinds.mdx`)
still say rename is `ctrl+r`; they are upstream's site and are left unchanged.

**Sync checklist:** re-check the prompt's history ↑/↓ layers (the search layer mirrors their `enabled`
condition), the focus effect, `resolve`'s keybind block, and `Definitions` (rename's default and the new
key). If upstream adds its own history search or binds Ctrl+R in the prompt, compare and drop one.

### Home notices and tips (feature/home-notices)

Notices under the home logo, the same text as the VS Code chat panel (`util/src/kete/notices.ts`, shared;
the TUI passes `/agents`, the panel `/agent`), and one tip per launch (`tui/src/kete/home-notices.tsx`,
`tui/src/kete/home-tips.ts`, `docs/home-notices.md`). Conditions come from the new `kete.sync` `status`
plugin RPC (`schema/src/kete/sync.ts`, registered in `core/src/kete/sync/plugin.ts`) and upstream's
`fs.list`, so no new HTTP endpoint and no protocol regeneration.

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/routes/home.tsx` | Import; `<KeteHomeNotices />` in a `kete_change start/end` block after `<UpdateNotification>` | `SlotMap` (`plugin/src/tui/context.ts`) has no slot under the logo; adding one changes the plugin API contract |
| `tui/src/config/index.tsx` | `tips` field on `Info` (one line after `statusline`) | the TUI config schema is upstream's; a display setting like `animations` |
| `tui/test/fixture/tui-client.ts` | Answers `/api/rpc/kete.sync/status` (signed out, no agents) beside the other `kete.*` RPC lines | the fixture throws on unknown requests; upstream already answers `/api/fs/list` |

**Sync checklist:** re-check `home.tsx`'s column (logo, `UpdateNotification`, the Kete bottom spacer,
prompt): the notices measure their own height and render only whole notices, so the prompt keeps its rows.
If upstream adds a slot under the logo or its own home tips, move to it and drop the `home.tsx` edit.

### YAML-only front matter (GHSA-m7hc-g593-r9wg)

| File | Change |
| --- | --- |
| `core/src/config/markdown.ts` | `parse` refuses front matter in any language other than YAML and passes gray-matter engines that throw for JavaScript/CoffeeScript, so a `---js` block in agent, command or skill markdown is never evaluated. Upstream calls `matter(content)` with defaults, which include an `eval`-based engine. Re-check on every sync, and report it upstream once the advisory is public |

### Upstream test edits

55 upstream test files and `core/script/test.ts` were updated so their fixtures
and assertions read `Brand` values. Examples: fixture paths (`kete.json`,
`.kete/`), expected directories, help text, terminal titles, User-Agents, and
subprocess environments (`KETE_*`). Each changed line is marked.

One recorded HTTP fixture has no marker (`.json`):
`core/test/fixtures/recordings/session-runner/openai-chat-streams-text.json`. Its
recorded system prompt reads "running in Kete Code".

`core/test/worktree.test.ts` also checks the `KETE_WORKTREE_*` setup-script variables.

`core/test/session-create.test.ts` no longer expects a type error for a child session with its own
`location` (see Subagent worktrees).

### Merge notes

- Most conflicts will be single marked lines. Re-apply them by pointing the
  literal at `Brand`.
- If upstream adds new `.opencode` / `opencode.json` literals, config discovery
  will silently miss them. After each sync, run
  `git grep -nE '"\.opencode"|opencode\.jsonc?' -- packages/*/src` and review
  any new hits.
- If upstream adds user-facing "OpenCode" strings, run
  `git grep -n 'OpenCode' -- packages/{cli,core,server,tui,util}/src` after each sync.

## Tooling (chore/upstream-sync)

`packages/kete-tools` and `packages/kete-vscode` are Kete-owned. Adding them as workspaces changes one upstream file:

| File       | Change                                                                                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun.lock` | **No marker possible (lockfile):** `packages/kete-tools` and `packages/kete-vscode` workspace entries. `upstream:sync` regenerates the lockfile, so this never conflicts |

## Chat panel design (docs/tasks/2026-09-29-chat-panel-design)

The chat panel's redesigned empty state, header and composer (Kete brand tokens, the Auto/Ask/Plan
permission-mode toggle) are Kete-owned (`packages/app/src/kete/`, `packages/kete-vscode/`). Seven
upstream files carry marked edits so the panel can render and wire into them; everything else
(tokens, CSS, components, the bridge) needs no upstream change.

| File                                                     | Change                                                                                                                                                                     |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/app/src/new-session/view.tsx`                  | Renders `KetePanelHeader`/`KeteEmptyState`/`KeteCliHint` in place of the placeholder wordmark, wraps them in `KeteNewSessionLayout` (`data-kete="panel-stack"`) so panel.css can split a scrolling area (hero, tip, notices, CLI hint) from a footer pinned to the bottom (composer, project/workspace row); stops rendering `NewSessionTips` on this screen (its absolute bottom-4 popup would overlap the now-truly-pinned footer) — its definition and schemas are kept, still covered by `runtime/persistence/consumers.test.ts` |
| `packages/app/src/composer/composer.tsx`                 | Passes `KeteCommandsButton`/`KeteModeToggle` into `ComposerEditor`'s new `kete` slot                                                                                        |
| `packages/app/src/composer/editor/editor.tsx`             | An optional `kete?: { start, end }` prop (the toolbar has no other extension point) and a `kete-effort` class panel.css hides under 380px                                  |
| `packages/app/src/new-session/composer-adapter.ts`        | `session.create`'s `metadata` carries a new session's chosen permission mode (`KeteModeDraft`), the only race-free place to set it before the first tool call              |
| `packages/client/src/solid/data.ts`                       | `Data["session"].create`'s input type gains an optional `metadata` field (its body already forwarded `...payload`, including `metadata`, unchanged)                        |
| `packages/app/src/settings/about/about.tsx`               | A credit for the wordmark's bundled font (Bricolage Grotesque, SIL OFL 1.1), linking its licence text (commit d8db0ac466)                                                   |
| `packages/app/index.html`                                 | Favicon: the Kete mark (`mark.tsx`'s `MARK_RECTS`) as a data-URI SVG, in place of the "k" placeholder (commit d8db0ac466)                                                    |

## Job mode, part 1 (feature/job-tool-isolation)

Job mode (`KETE_JOB_MODE`, docs/jobs.md "Job mode"): a fail-closed build for the cloud-job runtime
image, ahead of a second-user root helper that isn't written yet. Everything Kete-owned lives under
`kete/` paths (`util/src/kete/job-mode.ts`, `util/src/kete/tool-runner.ts`,
`core/src/kete/job-request.ts` and `job-request/*.ts`, `core/src/kete/job-plugin.ts`,
`server/src/kete/job-server.ts`, `cli/src/kete/job-connection.ts`) and needs no markers. Two
upstream files carry marked edits:

| File                             | Change                                                                                                                                                                     |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/src/routes.ts`            | Import, and `...KeteJobServer.replacements(options)` appended after `...overrides` in `build`'s replacement list — job mode must stay **last**, so it wins over every other replacement (the workerd profile's own `CrossSpawnSpawner.node` replacement is the precedent for this seam) |
| `core/src/plugin/internal.ts`     | Import, `KeteJobPlugin.Plugin` registered in `post` immediately **before** `KeteUnattended.Plugin` (which must stay last), and its id added to the existing marked `guarded` block |

Also, **no marker possible (JSON):** `server/package.json` gained `@opencode/ai` as a direct
dependency (it was already a transitive one through `@opencode/core`) — `kete/job-server.ts` needs
`RequestExecutor.Service`'s tag directly to build the job-mode request-executor node. `bun.lock`'s
matching change is the mechanical `bun install` output of that dependency. `bun install` after any
upstream sync that changes `@opencode/ai`'s own exports.

The process seam is upstream's own `ChildProcessSpawner` service (Effect), which ~20 existing spawn
sites already funnel through (`CrossSpawnSpawner.node`, `AppProcess`, `Environment.spawner`); job
mode replaces it with a fail-closed stub instead of adding a new one. `PersistentPty`'s and
`Formatter`'s own upstream `Interface`s are copied structurally to build their job-mode refusing/
no-op layers (no upstream edit — `Layer.succeed` against the existing service tag).

**Sync checklist**, on top of the usual one:

- Re-run `packages/core/test/kete/job-spawn-sites.test.ts` (AC1): a new upstream spawn site (a new
  tool, a new VCS backend, a new formatter) needs classifying in its allowlist, or the test fails
  with "classify this spawn site."
- Re-check `server/src/routes.ts` `build`'s replacement order: `...KeteJobServer.replacements(options)`
  must stay the last entry. An upstream reorder here would silently drop job mode's restrictions.
- Re-check `core/src/plugin/internal.ts`'s `post` list: `KeteJobPlugin.Plugin` must stay immediately
  before `KeteUnattended.Plugin`, which must stay last.
- If upstream adds a new gateway-shaped wire protocol (a new `@opencode/ai` protocol route), add a
  `core/src/kete/job-request/<family>.ts` adapter and a `family()` case in `job-request.ts`, or that
  route is refused outright in job mode (fail closed, not a bug — but worth a deliberate decision).

## Job mode, piece A1 (feature/job-socket-server)

In a cloud job, `kete`'s own server listens on a unix socket in a private directory, the per-run
password and the gateway key travel by descriptor, both `kete` processes are non-dumpable, and the
`?auth_token=` query credential is refused (docs/jobs.md "Job mode"). Kete-owned code needs no
markers: `server/src/kete/socket-listen.ts`, `server/src/kete/constant-time.ts`,
`cli/src/kete/{dumpable,job-serve,job-preflight,job-standalone}.ts`, `util/src/kete/job-secrets.ts`,
`core/src/kete/gateway.ts`. `cli/src/services/standalone.ts` is **not** edited: job mode's child is
a Kete sibling (`cli/src/kete/job-standalone.ts`) reusing upstream's `selfCommand()` and
`CrossSpawnSpawner`. Seven upstream files carry marked edits:

| File | Change | Why no seam |
| --- | --- | --- |
| `server/src/options.ts` | `socket` field in `ServerOptions` | the only way options reach `ServerProcess.start` |
| `server/src/process.ts` | Import; `bound` uses `KeteSocketListen.bind(options.socket)` when `socket` is set, else upstream's `listen` | `listen`/`bind` are private and TCP-only |
| `server/src/auth.ts` | Import; the password is compared with `KeteConstantTime.equal` instead of `===` (everywhere, not only in job mode) | the comparison itself is the defect |
| `server/src/middleware/authorization.ts` | Import; `credentialFromRequest` returns the empty credential when `?auth_token=` is present in job mode | credential extraction is private to this file |
| `cli/src/server-process.ts` | Import; `Options.socket`; `KeteJobServe.prepare` block at the top of `processEffect`; the password comes from it in job mode; `socket` passed to `start` | the password is read and the server started inside `processEffect`, with no hook between |
| `cli/src/commands/commands.ts` | `serve`'s `--socket` flag (job mode only) | `serve`'s Spec is upstream |
| `cli/src/commands/handlers/serve.ts` | Passes `socket` to `ServerProcess.run` | maps flags to `ServerProcess.run` |

**Sync checklist**, on top of the usual one:

- `server/src/process.ts`: if upstream changes `listen`/`bind`'s returned shape (`{ http, server,
  scope }`) or how `start` uses it, mirror it in `server/src/kete/socket-listen.ts` `bind`.
- `cli/src/server-process.ts`: `KeteJobServe.prepare` must stay before `Env.password` is read and
  before anything listens; a new `ServerProcess.run` mode must be refused by it in job mode. Don't
  auto-format the password ternary there: its original branches are deliberately not re-indented
  under the new outer level, and reformatting would change unmarked upstream lines.
- `server/src/middleware/authorization.ts`: a new credential source (another query parameter, a
  cookie) needs the same job-mode refusal; `server/src/auth.ts`: keep the constant-time compare.
- If upstream's `services/standalone.ts` changes how it spawns or reads its ready line, check
  whether `cli/src/kete/job-standalone.ts` should follow.

## Job mode, piece A3 (feature/job-file-confinement)

`openat2` confinement of `kete`'s own working-tree access and the entrypoint-owned audit pipe
(docs/jobs.md "Job mode"). **No upstream file is edited**: the confinement is three `LayerNode`
replacements in the Kete-owned `server/src/kete/job-server.ts` (`Environment.node` →
`core/src/kete/job-files.ts`, `FSUtil.node` → `util/src/kete/job-fs-util.ts`,
`FileSystemSearch.node` → `configured({ fff: false })`), and the audit sink is a storage seam inside
the Kete-owned `core/src/kete/audit.ts`.

**Sync checklist**, on top of the usual one:

- `FSUtil.Interface` (`util/src/fs-util.ts`) or effect's `FileSystem`: a new method fails
  `util/test/kete/job-fs-util.test.ts`'s exhaustiveness check; classify it (routed, refused or
  delegated) in `job-fs-util.ts`.
- `Environment.FilesImpl` (`core/src/environment/files.ts`): a new method must be implemented by
  `KeteJobFiles.driver` (else `execDefaults` would run it through the tool runner);
  `core/test/kete/job-files.test.ts` asserts all methods are overridden, and
  `job-files-linux.test.ts` runs the shared conformance suite against the job driver.
- A new in-process `node:fs`/`Bun.file`/`FileSystem` site in `core`/`server` fails
  `core/test/kete/job-fs-sites.test.ts`; classify it.
- If upstream changes `Environment.node`'s or `FSUtil.node`'s tag or deps, re-check the
  replacements in `job-server.ts`.

## Local models (feature/local-models)

Remote and LAN Ollama / LM Studio / vLLM hosts, a status RPC, models without tools, and offline mode
(`docs/tasks/2026-10-04-local-models`, `docs/local-models.md`). Kete-owned code needs no markers:
`util/src/kete/offline.ts`, `schema/src/kete/local-models.ts`, `core/src/kete/{local-hosts,
local-models,offline}.ts`, and the offline no-ops in `core/src/kete/{gateway,run-checks}.ts` and
`core/src/kete/sync/plugin.ts`. `schema/src/config/kete.ts` (`kete.offline`) is Kete-owned too.
Kete-owned CLI code: `cli/src/kete/{offline,offline-startup,models-pull,models-list}.ts` and the offline
refusals in `cli/src/kete/{login,sync,upgrade,updater}.ts`. Kete-owned client code: the shared picker
rules `util/src/kete/local-picker.ts`, TUI `tui/src/kete/{local-models.ts,local-offer.tsx,local-status.tsx}`,
web `app/src/kete/{local-models.ts,local-ui.tsx}` and the panel wiring in `app/src/kete/{panel.tsx,
panel.css,composer-controls.tsx}`.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/provider/{ollama,lmstudio,vllm}.ts` | Import; the exported plugin is `make(KeteLocalHosts.envOrigin("<id>"))` instead of `make()` (1 line each). `envOrigin` is undefined unless a `KETE_*_HOST`/`OLLAMA_HOST` is set, so upstream's default (none in a remote workspace, v2.1.4) still applies | `origin` is the plugins' only host input apart from config (which still wins); the instances are built at module load |
| `core/src/plugin/provider/local.ts` (shared by the three since v2.1.4) | Import of `KeteOffline` (core); one marked line at the start of `discover`: `if (yield* KeteOffline.blocks(config, current.baseURL)) return undefined` (offline mode on and the base URL isn't on this machine or a private network: no discovery request, no API key sent; checked on every tick, so a project `kete.offline` counts) | discovery is closure-private and runs on the plugin's own timer; no hook can stop its requests |
| `core/src/plugin/provider/local.ts` | Marked block in `make`: a second `ctx.event` subscription clears this host's discovery cache entry and calls `refresh()` on `rpc.kete.local-models.rediscover` (for any of the three; the RPC names the provider) | the discovery cache and `refresh` are closure-private; no hook triggers them |
| `core/src/plugin/internal.ts` | Imports; `KeteLocalModels.Plugin` and `KeteOffline.Plugin` in `post` after `ConfigPolicyPlugin`, before `KeteJobPlugin`; `KeteOffline.Plugin.id` in `guarded` | internal plugins can only be registered here; repository config must not be able to remove offline mode |
| `core/src/session/runner/llm.ts` | The existing marked `checks({...})` call also passes `model: loaded.model` | the runner check needs the resolved model; no hook can fail a step |
| `core/src/session/runner/model.ts` | Import; `ModelUnavailableError.message` appends `KeteOffline.unavailableHint()` (empty unless offline) | a model removed by offline mode fails here, before any Kete code runs |
| `core/src/plugin/provider/opencode.ts` | Imports (`Config`, core `KeteOffline`, `Option`); `Effect.serviceOption(Config.Service)` (an optional lookup, so the plugin's declared requirements and upstream's tests stay unchanged); `load` reads `KeteOffline.active(config)` (env flag or `kete.offline` as loaded now; env flag only without config) and returns the last snapshot instead of fetching the Console config while offline | the plugin's own network call; no switch exists |
| `cli/src/index.ts` | `import "./kete/offline-startup"` inside the existing marked first-import block (right after the env bridge); `Handlers.models` becomes `{ $, pull }` (marked block) | offline mode must be decided before any module reads the environment, and only the entry point runs first; the handler map is the only place a subcommand's handler is registered |
| `cli/src/framework/runtime.ts` | Import; `Command.withGlobalFlags([PrintLogs, KeteCommands.Offline])` | global flags are registered only here; the flag's value is acted on before parsing (`kete/offline-startup.ts`), this makes the parser accept `--offline` on every command and shows it in help |
| `cli/src/commands/commands.ts` | `models` spec gains `commands: [KeteCommands.modelsPull]` (1 line) | the command tree has no extension point for a subcommand of an upstream command |
| `cli/src/services/server-connection.ts` | Import; `resolve` runs its input through `KeteCliOffline.connection` first (offline: private server; `--server` refused) | the connection choice is made only here; the background service may have been started online and a remote server's mode can't be checked |
| `cli/src/commands/handlers/models.ts` | Import; the output lines come from `KeteModelsList.lines(models, isTTY)` (local models get `tools:/vision:/ctx:` on a TTY; piped output unchanged) | the handler builds its lines inline; no hook |
| `tui/src/component/dialog-model.tsx` | Imports; `useKeteLocalStatus()`; each model's category/provider name/description/footer go through `dialogFields` (local models: "Local" group, "no tools" and context badges); the options end with `unreachableOptions(...)` (one row per unreachable local server; selecting shows the hint) | the dialog builds its options inline; no slot or hook adds rows or badges |
| `tui/src/plugin/builtins.ts` | Import and register `KeteLocalStatus` after `KeteBalance` (the "Offline" footer indicator) | built-in TUI plugins are registered only here |
| `tui/src/app.tsx` | Import; `useKeteLocalModels()` once in `App` (first-run offer; once-per-session no-tools notice) | the offer needs the app's model selection, dialog and toast, which no plugin API exposes |
| `tui/test/fixture/tui-client.ts` | Answers `POST /api/rpc/kete.local-models/status` with an empty status | the fixture fails on any unexpected request, and the model dialog now asks for status |
| `app/src/providers/models/select-dialog.tsx` | Imports; `<KeteLocalBadges>` after the Latest badge in the dialog rows and menu rows; local group titles in the menu via `groupTitle`; `<KeteLocalUnreachable />` above the dialog's model list | the picker has no extension point for badges, group titles or extra rows |
| `app/src/providers/models/provider-group.tsx` | Import; a group's title goes through `groupTitle` ("Local · Ollama") | the section header builds the title inline |

**Sync checklist**, on top of the usual one:

- `plugin/provider/{ollama,lmstudio,vllm}.ts`: the `make(origin)` signature and `configured()` (config
  `baseURL` over `origin`) are what `KeteLocalHosts` and the status probe (`core/src/kete/local-models.ts`
  `target`) mirror; if upstream changes endpoint paths (`/api/tags`, `/api/show`, `/api/v1/models`,
  `/health`, `/v1/models`), update the probe.
- `session/runner/llm.ts`: `checks` must still be called before every step with the resolved model.
- `plugin/host.ts`: plugin event streams must keep passing `rpc.*` events through (rediscovery).
- `cli/src/index.ts`: `./kete/offline-startup` must stay the import right after `./kete/env-bridge`.
- `cli/src/services/server-connection.ts`: every connection must still go through `resolve` (offline
  forces `--standalone` there).
- `tui/src/component/dialog-model.tsx`: if upstream restructures the options, keep the Local group,
  badges and unreachable rows (tests: `tui/test/kete/local-models.test.tsx`).
- `app/src/providers/models/select-dialog.tsx`: if the rows or the list container move, keep the badges
  and the unreachable lines next to them.

## Unattended secret hygiene (fix/unattended-secret-hygiene)

Commands the agent runs don't see Kete's own credentials, and in an unattended run no credentials at
all (`docs/tasks/2026-10-05-unattended-secret-hygiene`, `docs/jobs.md` "Secrets in an unattended run").
The rules live in the Kete-owned `core/src/kete/tool-env.ts`; `kete.unattended.passEnv` is in the
Kete-owned `schema/src/config/kete.ts`. `kete job run`'s project-config trust check is Kete-owned
(`cli/src/kete/job-project-config.ts`, `job-run.ts`, `job.ts`, `commands.ts`) and touches no upstream file.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/shell.ts` | Import; `create`'s `env` spreads `KeteToolEnv.withoutKeteCredentials(sessionEnvironment ?? process.env)` instead of the raw environment (1 marked line) | the `shell.create.before` hook runs after the environment is built but carries no session, and a plugin hook could be removed by config; the always-on part needs no session |
| `core/src/tool/plugin/shell.ts` | Import; a marked block building the `KeteToolEnv.Lookup` (session getter, `kete` config); one marked line in the `before` callback: `invocation.env = yield* KeteToolEnv.forSession(...)` after `prepare` | only the shell tool knows the session a command belongs to at spawn time (`ShellCreateBefore` has no session ID) |

**Sync checklist:** if upstream renames `Shell.create`'s `env` construction or the shell tool's `before`
callback, keep both calls: the first on every shell, the second with the tool's `context.sessionID`. If
upstream adds another agent-driven way to spawn commands (a new tool), route its environment through
`KeteToolEnv.forSession` too. Test: `core/test/kete/tool-env-shell.test.ts`.

## Local OS sandbox (feature/local-sandbox)

The agent's shell commands run in `sandbox-exec` (macOS) or `bwrap` (Linux) — ADR 0013,
`docs/sandbox.md`, `docs/tasks/2026-10-08-local-sandbox`. The logic is Kete-owned
(`core/src/kete/sandbox.ts`, `core/src/kete/sandbox/*`, `schema/src/kete/sandbox.ts`,
`schema/src/config/kete.ts`, `cli/src/kete/sandbox.ts`, `tui/src/kete/sandbox-status.tsx`); the
approval mark is set in the Kete-owned `permission-mode.ts` and `unattended.ts`.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/shell.ts` | Import; `const sandboxed = KeteSandboxPlans.wrap(invocation, invocation.shell, args)` and `ChildProcess.make(sandboxed.file, sandboxed.args, …)` (2 marked lines) | the `shell.create.before` hook can change the shell and command but not the spawned program and its arguments; the plan is keyed by the invocation object, so commands the shell tool didn't plan (the user's `!` commands) are unchanged |
| `core/src/tool/plugin/shell.ts` | Imports; input field `sandbox` (`"network" \| "off"`); a marked block creating the sandboxer (needs `Global`, `Location`); the permission check's metadata held in a variable and `KeteSandbox.remember(invocation, metadata)` (the hooks mark a person's approval on it); in `before`, `sandbox.prepare(invocation, context.sessionID, …)` with a `permission.assert` for `sandbox_off`/`sandbox_network`; release of Linux placeholders on error and after the command; a marked block appending the sandbox notice to the output | only the shell tool knows the session, the permission outcome and the command's cwd at spawn time |
| `core/src/plugin/internal.ts` | Import; `KeteSandbox.Plugin` in `pre` after `KetePermissionMode.Plugin`; `KeteSandbox.ApprovalPlugin` last in `post` (after `KeteUnattended.Plugin`); both ids in `guarded` | internal plugin registration list; guarded so repository config can't remove the hook that makes requested escapes ask |
| `core/src/permission.ts` | Import; a marked block in `reply`: a "once"/"always" reply to a shell request marks that request's metadata `kete.sandbox.approved` (network in the sandbox); requests an "always" resolves without showing them are not marked | the reply is the only place that knows a person answered this very request; hooks see only "ask" |
| `tui/src/util/permission.ts` | A marked block: prompt title and lines for `sandbox_off`/`sandbox_network` (the command and what approving means) | the presentation switch has no extension point; otherwise the prompt says only "Call tool sandbox_off" |
| `app/src/runtime/i18n/en.ts` | Two marked keys: `settings.permissions.tool.sandbox_{off,network}.description` | the web/VS Code/JetBrains permission dock reads its description from these keys |
| `core/test/tool-shell.test.ts` | Two marked lines: `Global.node`, `Location.node` in the shell plugin's test deps | the shell tool now requires them |

**Sync checklist:** if upstream changes how `Shell.create` spawns (`ChildProcess.make` arguments) or
the shell tool's `before` callback / permission metadata, keep: the wrap at the spawn, `remember`
after the shell permission check, `prepare` after `KeteToolEnv.forSession`, and the release. If
upstream adds another agent-driven command tool, route it through `KeteSandbox` too. Tests:
`core/test/kete/sandbox*.test.ts` (the integration ones run the real sandbox; CI installs bubblewrap).

## Session task list (feature/wave1a-todo)

Upstream v2 removed its `todowrite` tool (`7feefb697f`, #35989). Kete re-adds it as a plugin
(`core/src/kete/todo.ts`, `schema/src/kete/todo.ts`, `tui/src/kete/todo.tsx`,
`app/src/kete/todo.ts`, `app/src/kete/todo-dock.tsx`; `docs/todo.md`). The list is served by the
existing plugin RPC route, so no endpoint or protocol change. Plan mode's allowlist
(`kete/permission-mode.ts`) is Kete-owned.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteTodo.Plugin` last in `pre` | internal plugin registration list |
| `tui/src/plugin/builtins.ts` | Import; `KeteTodo` in `builtins` | built-in TUI plugin list |
| `app/src/composer/composer.tsx` | Import; `<KeteTodoDock />` before `ComposerEditor` | the composer has no slot above the editor |
| `core/test/location-layer.test.ts` | `"todowrite"` in the two expected tool lists (marked); also `"notebook"` (`core/src/kete/notebook.ts`, registered next to `WriteTool` in `core/src/plugin/internal.ts`) | the test lists every registered tool |
| `tui/test/fixture/tui-client.ts` | A marked route answering `kete.todo/get` with an empty list | the fixture refuses unknown requests, and the TUI asks for the list when a session opens |

**Sync checklist:** if upstream brings back a todo tool (`todowrite`) or a todo dock, drop Kete's and
keep the RPC only if clients still need it. session-ui's timeline hides `todowrite` parts
(`timeline/projection.ts`); the dock is what shows the list.

## Language server diagnostics (feature/wave1a-lsp)

v2 has no LSP runtime but keeps the `lsp` config key; `core/src/kete/lsp.ts` and `core/src/kete/lsp/*`
implement it as a plugin (a `tool.execute.after` hook on `edit`/`write`/`patch`), so the upstream
tools and their TODOs are untouched (`docs/lsp.md`).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteLsp.Plugin` after `KeteTodo.Plugin` in `pre` | internal plugin registration list |
| `core/test/kete/job-spawn-sites.test.ts` | (Kete-owned) `kete/lsp.ts` classified `seam` | — |

**Follow-up (not fixed):** upstream's formatter lookup (`core/src/formatter/builtins.ts`
`findExecutable`, via `core/src/util/which.ts` and the `which` package) has the flaw the LSP lookup
avoids: on Windows it searches the current directory first, and relative `PATH` entries resolve
against the current directory, so a repository could plant a formatter binary. Kete's LSP uses
`core/src/kete/lsp/executable.ts` instead (absolute PATH entries only, never inside the workspace).
Fixing the formatter means changing upstream code; left for a separate change.

`kete.lsp.unsandboxed` (Kete's schema) regenerated `protocol/openapi.json` and the client types.

**Sync checklist:** if upstream brings back an LSP runtime (its `file-mutation.ts`/`edit.ts` TODOs
resolved), compare and drop Kete's in favour of upstream's, keeping the sandboxing and the
project-config restriction. If upstream changes the `lsp` config schema, update `lsp/servers.ts`.

## Session sharing (feature/session-share)

`/share`, `/unshare`, `kete share|unshare` and the VS Code commands upload a redacted snapshot to the
Kete portal (`docs/sharing.md`, `docs/platform/session-shares-v1.md`). The logic is Kete-owned:
`core/src/kete/share/*`, `schema/src/kete/share.ts`, `util/src/kete/share.ts`, `tui/src/kete/share.tsx`,
`cli/src/kete/share*.ts`, `kete-vscode/src/share.ts`. The RPC `kete.share` is served by the generic
plugin RPC route, so there is no protocol or client regeneration. The `share` config field already
existed upstream and was read by nothing.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteShare.Plugin` in `post` after `KeteJobPlugin.Plugin` (so `KeteUnattended.Plugin` stays last; not in `guarded`) | internal plugin registration list |
| `core/src/session/transfer.ts` | Import; the existing marked `metadata:` line in `import` wraps `KeteAddDir.withoutDirs(...)` in `KeteShareRecord.without(...)` | a session import skips `setMetadata`, so this marked line is the only strip point (the `kete.dirs` precedent): an imported session must not claim someone else's share |
| `tui/src/routes/session/index.tsx` | Import; the `/share` and `/unshare` commands' `run:` bodies call `KeteShare.share` / `KeteShare.unshare`; `enabled: false` dropped from `/unshare`. The `unavailable` helper stays, now unused | the commands are defined inline in the route |
| `cli/src/index.ts` | Two `Handlers` entries, `share` and `unshare` | the handler map is the only routing seam |

The sync cache moved to version 3 (`util/src/kete/sync/cache.ts`, `sync.ts`): a cache written before the
`share` field is never revalidated with its ETag.

**Sync checklist:** if upstream starts sharing sessions again (`share` config, `/share`), compare it
with Kete's, which must keep going only to the Kete portal. Keep the strip in `transfer.ts` if
`import` is reshaped. Tests: `core/test/kete/share*.test.ts`, `tui/test/kete/share.test.tsx`.

## Config hooks (feature/wave1a-hooks)

`kete.hooks` (shell commands at PreToolUse, PostToolUse, UserPromptSubmit, Stop, SessionStart,
Notification) is a Kete plugin on the existing plugin hook system (`core/src/kete/hooks.ts`,
`core/src/kete/hooks/*`, `schema/src/config/kete.ts`, `docs/hooks.md`). Project hooks run only once
trusted; never in job mode. The config schema change regenerated `protocol/openapi.json` and
`client/src/promise/generated/types.ts`.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteHooks.Plugin` after `KeteLsp.Plugin` in `pre` | internal plugin registration list |
| `protocol/openapi.json`, `client/src/promise/generated/types.ts` | Generated: `kete.hooks` in the config schema | generated files |

**Sync checklist:** if upstream adds config-declared hooks, compare semantics and trust handling
before keeping both. If upstream changes `tool.execute.before/after`, `session.prompt` or the
session execution/permission/form events, re-check the event mapping in `kete/hooks.ts`.

## First-run setup (feature/first-run-setup)

One setup screen (sign in, own key, local model) when nothing is set up, `/setup`, and a `kete run`
no-model hint (`docs/tasks/2026-10-18-first-run-setup`). The logic is Kete-owned (`tui/src/kete/setup.tsx`,
`setup-login.ts`, `local-offer.tsx`, `util/src/kete/setup.ts`); sign-in runs `kete login` as a child.

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/feature-plugins/sidebar/footer.tsx` | "Connect provider" dispatches `kete.setup` instead of `provider.connect` (1 marked line) | the target is a literal command ID |
| `tui/src/component/prompt/index.tsx` | Import; `promptModelWarning` opens `<KeteSetupDialog />` instead of `<DialogIntegration />` (2 marked lines) | no hook for "prompt without a provider" |
| `cli/src/run/noninteractive.ts` | Import; both `UI.error(event.data.error.message)` use `KeteSetup.withHint(event.data.error)` | the error is printed inline from the event stream |
| `tui/test/feature-plugins/sidebar-footer.test.tsx` | Expects `kete.setup` | follows the footer change |
| `tui/test/fixture/tui-client.ts` | The default `kete.sync/status` answer is signed in (was signed out) | the fixture has no providers, so the first-run setup screen would open in every whole-app test; tests that need signed out answer it themselves |

**Sync checklist:** if upstream changes the sidebar's getting-started card, `promptModelWarning`, or where
`kete run` prints session errors, keep the three redirections. `core/test/kete/setup-hint.test.ts` pins the
no-model error that the hint matches.

## Folder trust (feature/folder-trust)

An untrusted folder's guarded project settings (MCP, providers, plugins, sharing, `kete.*`
integrations and hooks, formatter, shell, worktree, loosening permission rules) and `.kete/plugin(s)/`
code are held back until the person trusts the folder (`core/src/kete/folder-trust.ts`,
`core/src/kete/folder-trust/*`, `util/src/kete/folder-trust.ts`, `util/src/kete/trust-store.ts`,
`util/src/kete/folder-trust-store.ts`, `cli/src/kete/folder-trust.ts`, `cli/src/kete/trust.ts`,
`app/src/kete/global-forms.ts`, `app/src/kete/global-form-dock.tsx`, `docs/folder-trust.md`). No
server endpoint, protocol or schema type changed, so nothing was regenerated.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/config.ts` | Import; `KeteFolderTrust.Service` in `layer`; a map of the raw text `loadFile` read (cleared at the start of `load`); `load` passes its entries through `folderTrust.gate` with the project document paths (`sources.direct`, `<.kete>/kete.json(c)`) and `.kete` directories; reload on `folderTrust.changes()`; `KeteFolderTrust.node` in `configured()` deps | config loading is the only point every reader (MCP, providers, plugins, formatter, shell, permissions, `kete.*`, hooks) goes through, and it has no hook |
| `core/src/config/plugin/source.ts` | Import; service in `layer`; `scan` takes it and skips `Directory` entries `pluginsAllowed` refuses; `KeteFolderTrust.node` in `node` deps | `.kete/plugin(s)/` discovery happens here, not in config documents |
| `core/src/config/plugin/agent.ts` | Import; `Effect.serviceOption(KeteFolderTrust.Service)`; `loadEntry` passes a directory's decoded agent documents through `agentDocuments` | agent markdown permissions are decoded here, after config loading |
| `core/src/plugin/internal.ts` | Import; `KeteFolderTrust.Service` in `services` and its node in `requirements` | internal plugins see only the listed services |
| `core/script/test.ts` | `OPENCODE_TRUST_RUN_PARENT` = the script's pid for the test child (run trust, as `kete run --trust-project-config` gives its private server) | the suite's fixtures put guarded settings in temporary project folders; `test/kete/folder-trust.test.ts` builds the service without run trust |
| `cli/src/commands/commands.ts` | `...KeteCommands.trustParams` on `run` | flag list |
| `cli/src/commands/handlers/run.ts` | Imports; `KeteFolderTrustCli.connection` before `ServerConnection.resolve`; passes `trustProjectConfig` | where `kete run` picks its server |
| `cli/src/index.ts` | `trust: { $, list, add, remove }` handlers | handler table |
| `cli/src/run/run.ts` | Import; `trustProjectConfig` on the input; `warnIfHeld` once the session exists | `kete run`'s execution |
| `cli/src/run/noninteractive.ts` | Import; both `"global"` form cancel paths skip `kete.folder.trust` forms | the form stays pending (held back), not cancelled |
| `app/src/composer/composer.tsx` | Import; `<KeteGlobalFormDock />` above `KeteTodoDock` | composer layout |

**Sync checklist:** if upstream adds a trust or "workspace trust" concept, compare and prefer
extending it. If upstream changes `Config.load`'s sources or adds a config source, classify it in the
gate (project vs machine). If upstream renames `PluginSourceDirectory.names`, the agent source
directories or the permission key names, update `util/src/kete/folder-trust.ts` (a core test
compares the plugin names). If upstream gives MCP elicitations real session owners, the web dock
still serves the folder-trust form.

### Folder trust: security-review fixes (feature/folder-trust)

Project documents now load raw first (no `{env:…}`/`{file:…}` substitution) and are substituted only
once the folder is trusted; remote `skills` URLs, git `references` and `experimental.policies` allows
join the guarded set; a project `kete` object can't mask the machine-level `offline`, `integrations`,
`platform` and `unattended`; the TUI loads a project's `.kete/plugins/` only when the new
`kete.folder.trust` RPC (`schema/src/kete/folder-trust.ts`, `core/src/kete/folder-trust/rpc.ts`, served
by the existing `/api/rpc` route, nothing regenerated) says the folder is trusted
(`tui/src/kete/folder-trust.ts`).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/config.ts` | `loadFile` and `loadDirectory` take a mode (`"raw"`: no substitution; `"cached"`: substitute the text the raw pass read, never a new read); `load` builds the project part with a `loadProject(mode)` helper and hands `folderTrust.gate` an `assemble(substitute)` loader instead of the finished list (the non-project parts, wellknown included, load once) | substitution happens inside `loadFile`, before any hook could see the text |
| `core/src/config/plugin/agent.ts` | With no `KeteFolderTrust.Service` the seam strips loosening rules from every directory but the global config (`KeteFolderTrust.stripAgentDocuments`) instead of passing them | fail closed |
| `core/src/plugin/internal.ts` | Import; `KeteFolderTrustRpcPlugin.Plugin` after `KeteHooks.Plugin` | internal plugin registration list |
| `tui/src/plugin/context.tsx` | Import; the reconcile's discover step filters `props.directories` through `KeteTuiFolderTrust.allowed`; a `client.event.listen` that re-reconciles on `rpc.kete.folder.trust.changed` (trusted) | TUI plugin directories are discovered here, in the TUI process |

**Sync checklist:** if upstream changes `loadFile`/`loadDirectory`'s signatures or how `load` orders
its sources, keep the raw pass and the cached substituted pass in the same order. If upstream changes
`ConfigVariable.substitute`'s token syntax, update `substitutionTokens` and `fileTarget` in
`util/src/kete/folder-trust.ts`. If upstream changes how the TUI discovers `.kete/plugins`, keep the
trust filter on project directories.

### Folder trust: second security-review fixes (feature/folder-trust)

What is loaded is now bound to what was fingerprinted: a `{env:…}`/`{file:…}` token outside a JSON
string value can't be trusted; trusted project documents are substituted from the bytes the
fingerprint hashed and checked against their raw text (any change of shape fails closed); plugin code,
configured local plugins and agent rules of a store-trusted folder load only while their files still
match the trusted fingerprint (else Config reloads and asks again); the TUI asks the RPC about its own
directory and imports a project plugin directory only when its own digest equals the runtime's. The
`kete.folder.trust` RPC's `status` now takes `{ directories }` and returns `{ trusted, plugins }`
(served by the existing `/api/rpc` route; nothing regenerated).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/config.ts` | `loadFile`/`loadDirectory` take `"raw"` or a map that receives each project file's substituted text (instead of `"cached"`); `loadProject` takes the fingerprinted `files` and provides `KeteFolderTrust.checkedFiles(fs, files)` as `FSUtil.Service`, so `ConfigVariable.substitute` reads `{file:…}` targets from those bytes; `assemble` returns `{ entries, substituted }` | substitution reads files through the provided `FSUtil` inside `loadFile`; serving it there leaves `config/variable.ts` untouched |
| `core/src/config/plugin/source.ts` | `scan` drops a configured absolute plugin target `folderTrust.configuredPluginAllowed` refuses | configured local plugins are resolved here, and their own watcher rescans here without a config reload |
| `tui/src/plugin/context.tsx` | The discover step passes `process.cwd()` and the project directories to `KeteTuiFolderTrust.trusted` (was `data.location.default()`) | same seam as before |

**Sync checklist:** if upstream changes `ConfigVariable.substitute` (token syntax, the `//` line rule,
how a `{file:…}` path resolves or is inserted), update `substitute`, `misplacedToken` and `fileTarget`
in `util/src/kete/folder-trust.ts` (core test "the CLI's substitution is the runtime's" compares them),
and keep reading files through `FSUtil.Service.readFileString`. If upstream changes how
`ConfigPluginSource.scan` resolves configured plugin paths, update `configuredTargets`
(core) and `localPluginTargets` (util).

### Folder trust: third security-review fixes (feature/folder-trust)

The TUI's server-reported plugin list goes through the same check as discovery: a local plugin it
reports outside the global plugin directory is imported only when the `kete.folder.trust` RPC lists
its directory (the directory of its server entrypoint) with a digest equal to the TUI's own
(`KeteTuiFolderTrust.serverTargets`); otherwise it's dropped. The RPC now answers for a local plugin
inside a project plugin directory or a project-configured local plugin (only while the folder is
trusted and, store trust, those files still match the trusted fingerprint) and for one inside a
machine-configured local plugin (always). No new endpoint or schema shape; nothing regenerated.
`enabled_providers`/`disabled_providers` (which config/normalize.ts turns into `provider.use` policy
statements) are fingerprinted, and `enabled_providers` is guarded and shown (util only, no upstream edit).

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/plugin/context.tsx` | The server-plugins entries in `reconcile` come from `KeteTuiFolderTrust.serverTargets(serverTuiPlugins(), props.directories, …listed(client.api, process.cwd(), …))` instead of mapping every server plugin to its directory | the server list is merged into the reconcile's entries here; no hook between the list and the import |

**Sync checklist:** if upstream changes how the TUI turns a server plugin into an entry (today
`path.dirname(source.path)` for a local one), keep `serverTargets` in step, and if
`config/normalize.ts` grows other keys that generate allow rules, add them to the util guarded values.

## Shell completions (feature/shell-completions)

`kete completion [bash|zsh|fish|powershell]` (`cli/src/kete/completion*.ts`, `.github/README.md`
"Shell completions"). bash, zsh and fish are Effect's own `--completions` scripts: the handler rebuilds
the command tree from the `Spec` nodes the way `framework/runtime.ts`'s `provide` does (without
handlers) and captures `--completions <shell>`. PowerShell is Kete's generator; each command's flags
come from its captured `--help` doc, because a command's flags are otherwise reachable only through
Effect internals. The spec is in `KeteCommands.specs`, so `commands.ts` is unchanged.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | `completion` handler → `kete/completion-command.ts` (one marked line) | the handler map is the only place a command's handler is registered |

**Sync checklist:** if upstream changes `provide` in `framework/runtime.ts` (how subcommands and alias
nodes are attached) or `Runtime.run`'s global flags, mirror it in `kete/completion-tree.ts`'s
`attach`/`build`; `test/kete/completion.test.ts` compares `kete completion <shell>` with
`kete --completions <shell>` and fails if they drift. If upstream adds its own `completion` command,
compare and drop one.

## Release notes (feature/release-notes)

The root `CHANGELOG.md` (Kete-owned) is the CLI's user-facing notes. `cli/script/kete-release-notes.ts`
reads the section for the version being built (`## Unreleased` for a preview or pre-release; nothing
when it's missing) through `@opencode/util/kete/changelog`, and the build embeds it as
`KETE_RELEASE_NOTES`. The builtin TUI plugin `tui/src/kete/release-notes.tsx` adds `/release-notes` and
shows the notes once after an upgrade (TUI storage `kete-release-notes`). `kete-tools changelog:check`
fails a stable tag without its section (`kete-release.yml`). Runbook: `docs/release.md` step 2.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/script/build.ts` | Import; `releaseNotes` computed once; `KETE_RELEASE_NOTES` in `define` | the build's `define` map is the only way to embed a build-time constant |
| `tui/src/plugin/builtins.ts` | Import; `KeteReleaseNotes` in `builtins` | builtin plugin registration list |
| `tui/test/fixture/app.ts` | Optional `app` input (version, channel) | the fixture hard-codes the app; tests need a release version and channel |

**Sync checklist:** if upstream changes how `build.ts` builds (several `Bun.build` calls, a different
`define`), keep `KETE_RELEASE_NOTES` in every one that bundles the TUI. If upstream adds its own
changelog or "what's new" view, compare and drop one.

## Problem reports (feature/bug-report)

`kete bug [description]` (`cli/src/kete/bug.ts`, `bug-flow.ts`) and `/feedback` (alias `/bug`, builtin TUI
plugin `tui/src/kete/feedback.tsx`, side effects in `feedback-deps.ts`) build the same privacy-safe report
with `@opencode/util/kete/bug-report` (scrubbing, log field allowlist, issue link) and
`bug-report-file` (log tail, 0600 save). `Brand.urls.issues` is now Kete's public tracker and
`Brand.urls.securityReport` the private advisory form. The browser opens the pre-filled bug-report
form only on the person's yes / Open issue; opening it sends the report to GitHub in the link, and it
becomes public only when the person submits the issue (`KeteBugReport.LINK_NOTICE`).

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | `bug` handler → `kete/bug.ts` (one marked line) | the handler map is the only place a command's handler is registered |
| `tui/src/plugin/builtins.ts` | Import; `KeteFeedback` in `builtins` | builtin plugin registration list |
| `tui/src/component/error-component.tsx` | Imports (`open`, `Global`, `KeteBugReport`, `KeteBugReportFile`); message and stack scrubbed (home → `~`, secrets) before the report is built, and the message cut to one line of at most 200 bytes with paths and payloads masked (`scrubLine`, `MAX_MESSAGE`); an "Open issue" action (key `o`) that opens the form; `buildIssueURL`'s base is `Brand.urls.issues` instead of OpenCode's tracker; footer text (`KeteBugReport.LINK_NOTICE`) | the crash screen is the error boundary's fallback, rendered outside the plugin tree, so a plugin can't add an action to it |

**Sync checklist:** if upstream changes the crash screen's actions, key handler or `buildIssueURL`, keep the
scrubbing, the Kete tracker base and the Open issue action. If upstream adds its own `bug`/`feedback`
command or a `/feedback` slash command, compare and drop one.

## Setup checks (feature/doctor)

`kete doctor` (`cli/src/kete/doctor.ts`, `doctor-flow.ts`) and `/doctor` ("Check setup", builtin TUI
plugin `tui/src/kete/doctor.tsx`) run the same checks (`@opencode/util/kete/doctor`): install and PATH,
the runtime, config files, folder trust, account, providers and default model, MCP servers, the OS
sandbox and the terminal. The runtime's part comes from the `kete.doctor` plugin RPC
(`core/src/kete/doctor.ts`, schema `schema/src/kete/doctor.ts`), which re-checks each config file the last
load read the way `Config.loadFile` + `parseInfo` do (substituted where the loader substitutes: machine
files always, project files once trusted), because the loader drops an invalid file whole and only logs it.
The file list comes from `KeteFolderTrust.configFiles()` (the raw texts `gate` already receives), so
`config.ts` is not touched. Read-only, and offline apart from the local runtime.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | `doctor` handler → `kete/doctor.ts` (one marked line) | the handler map is the only place a command's handler is registered |
| `core/src/plugin/internal.ts` | Import; `KeteDoctor.Plugin` in the internal plugin list | internal plugin registration list |
| `tui/src/plugin/builtins.ts` | Import; `KeteDoctor` in `builtins` | builtin plugin registration list |
| `tui/test/fixture/tui-client.ts` | Fake answers for `kete.doctor/check` and `/api/model/default` | the fixture's fake server rejects unknown requests |

**Sync checklist:** if upstream's `Config.loadFile`/`parseInfo` changes how it substitutes, parses,
normalizes or validates a file, make `core/src/kete/doctor.ts` match. If upstream adds its own `doctor` command or config
diagnostics API, compare and drop one.

## Built-in /commit and /pr (feature/git-helpers)

`core/src/kete/git-commands.ts` registers `/commit`, `/pr` and `/security-review` as prompt commands, like upstream's `/init`
and `/review` (`plugin/command.ts`). They are plain prompts: the agent's git and `gh`/`glab` commands go
through the permission system and the sandbox. The templates contain no ``!`…` `` interpolation. A config
command with the same name replaces them, because `ConfigCommandPlugin` loads later (`post`).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteGitCommands.Plugin` in the internal plugin list | internal plugin registration list |

**Sync checklist:** if upstream adds its own `commit` or `pr` command, compare and drop one.

## Terminal setup (feature/terminal-setup)

`kete terminal-setup` (`cli/src/kete/terminal-setup.ts`, `terminal-setup-flow.ts`) and `/terminal-setup`
(builtin TUI plugin `tui/src/kete/terminal-setup.tsx`) use `@opencode/util/kete/terminal-setup` to detect
the terminal and say whether Shift+Enter reaches the prompt (`input.newline` is already
`shift+return,ctrl+return,alt+return,ctrl+j`). The CLI's only change is a VS Code family keybinding
(Shift+Enter sends ESC CR, read as Alt+Enter) in the person's `keybindings.json`, after a yes or `--yes`,
JSONC-preserving, with a backup.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | `terminal-setup` handler → `kete/terminal-setup.ts` (one marked line) | the handler map is the only place a command's handler is registered |
| `tui/src/plugin/builtins.ts` | Import; `KeteTerminalSetup` in `builtins` | builtin plugin registration list |

**Sync checklist:** if upstream changes `input.newline`'s default keys or stops asking for the kitty
keyboard protocol, update the guidance.

## Skill commands (feature/kete-skill-commands)

`kete skill add|list|update|remove` (`cli/src/kete/skill.ts`, `skill-flow.ts`; util `skill-source.ts`,
`skill-lock.ts`) install skills from a git repository or a local folder into `.kete/skills/` (or the global
config's `skills/`) after showing every file, with `skills.lock.json` v1 beside it. Core's skill loading is
unchanged.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | `skill` handlers → `kete/skill.ts` (one marked block) | the handler map is the only place a command's handler is registered |

**Sync checklist:** the CLI can't import core, so `skill-flow.ts` copies `Wildcard.match`
(`core/src/util/wildcard.ts`) and util `skill-source.ts` `frontmatter` mirrors
`core/src/config/markdown.ts`; if either changes upstream, change the copy. If upstream starts scanning
skills from other folders, update `list`.

## Plugin bundles (feature/kete-plugin-install)

`kete bundle …` (`cli/src/kete/bundle*.ts`, `source-fetch.ts` shared with `kete skill`; schema `kete/bundle.ts`) installs
bundles into the folders and config keys upstream already reads. `kete plugin` stays upstream's.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | `bundle` handlers → `kete/bundle.ts` (one marked block) | the handler map is the only place a command's handler is registered |
| `cli/src/commands/handlers/default.ts` | Passes `app.bundles` (`kete/bundle-tui.ts`) to the TUI unless `--server` is used | the TUI can't import the CLI |
| `tui/src/context/runtime.tsx` | `TuiApp.bundles` | what the CLI hands the TUI is typed here |
| `tui/src/plugin/builtins.ts` | Import; `KeteBundles` in `builtins` | builtin plugin registration list |

**Sync checklist:** `bundle-plan.ts` writes agent and command files for `config/plugin/agent.ts` and `command.ts`: if
their front-matter keys, name-from-path rule or `` !`…` `` pattern change upstream, check it still loads.

## Memory files (feature/memory-files)

CLAUDE.md compatibility, `@path` imports and nested CLAUDE.md (`core/src/kete/memory-files.ts`,
`memory-imports.ts`; config `kete.memory`). The plugin rewrites the `InstructionDiscovery` entries that
`ConfigInstructionPlugin` produced, and loads nested files through the tool `execute.after` hook, so
`tool/plugin/read.ts` and `config/plugin/instruction.ts` stay unedited.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteMemoryFiles.Plugin` in `post` right after `ConfigInstructionPlugin.Plugin` | internal plugins are only listed here, and its transform must run after upstream's |
| `core/src/plugin/internal.ts` | Import; `KeteAutoMemory.Plugin` in `post` right after `KeteMemoryFiles.Plugin` (auto memory, `core/src/kete/auto-memory.ts`) | internal plugins are only listed here |

**Sync checklist:** the plugin copies the ancestor walk of `instruction.ts` (`ancestorDirectories`, the
`global` exclusion rule, the watcher + 100 ms debounce shape) and the nested-folder walk of `read.ts`; if
upstream changes either, change the copy. It relies on `InstructionDiscovery` render order being map
insertion order and on transforms running in registration order.

## Extra working directories (feature/add-dir)

`--add-dir`, `/add-dir`, session metadata `kete.dirs`, plugin RPC `kete.add-dir` (`core/src/kete/add-dir.ts`,
`add-dir-plugin.ts`, `schema/src/kete/add-dir.ts`, `cli/src/kete/add-dir.ts`, `tui/src/kete/add-dir.tsx`).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/session/session.ts` | `setMetadata` runs `KeteAddDir.guard` and publishes its result | a session hook can't refuse a write; same lines as `KeteUnattendedPolicy.guardMetadata` |
| `core/src/session.ts` | `create` guards `input.metadata` before `inheritMetadata`; yields `FSUtil.Service` | `session.create` metadata doesn't pass through `setMetadata` |
| `core/src/plugin/internal.ts` | Import; `KeteAddDirPlugin.Plugin` right after `KeteUnattended.PolicyPlugin` in `pre` and in `guarded` | internal plugins are only listed here; a loosening hook must precede the tightening ones |
| `core/src/tool/plugin/shell.ts` | `folders` (`KeteAddDir.live`, re-validated per command) passed to `KeteSandbox.make` so the session's folders are writable; `FSUtil.Service` taken optionally (`Option` import) so upstream's shell tests need no new layer | the sandbox has no other way to learn the session |
| `core/src/session/transfer.ts` | `import` stores metadata through `KeteAddDir.withoutDirs` | an import publishes `Created` directly, skipping the metadata guard |
| `cli/src/commands/commands.ts`, `handlers/default.ts`, `handlers/run.ts`, `run/run.ts` | `--add-dir` flag, job-mode refusal, folders applied before the first prompt | upstream's flag spec and handlers; same blocks as `--permission-mode` |
| `tui/src/context/args.tsx`, `component/prompt/index.tsx`, `app.tsx` | `addDirs` arg; metadata of a new session merged with the permission mode's; startup hook | the TUI's args, new-session `metadata` and hook call site; same lines `--permission-mode` uses |

No protocol or config-schema change: session metadata is free-form and the RPC uses `POST /api/rpc/:rpcID/:method`.
**Sync checklist:** `Permission.evaluateInput` order (a `deny` is decided before the `evaluate` hooks) and
`FileAccess.resolve`'s `external_directory` resource shape (`<dir>/*`, forward slashes) are relied on.

## Command shell interpolations (GHSA-3hxr-ggpq-r784)

A command template's ``!`…` `` interpolations (`config/plugin/command.ts` `evaluateTemplate`) used to run
directly with `AppProcess`: no permission check, no OS sandbox, and for a project's commands even in an
untrusted folder (commands load either way). They now run through `core/src/kete/command-shell.ts`: the
`shell` permission check (so permission modes, shell-risk and policy hooks apply), `cd` targets inside the
workspace, the unattended credential filter, the OS sandbox, a 2-minute timeout. A project's command runs
none while the folder isn't trusted, or (store trust) when its file isn't the one that was trusted
(`KeteFolderTrust.commandAllowed`). Folder trust holds back and fingerprints project command files and
document commands with shell (`KeteFolderTrustRules.shellCommandFiles`, `documentShellCommands`; the
fingerprint is unchanged for folders without them).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/config/plugin/command.ts` | Imports; each config entry's commands tagged with their origin (machine or project) and, for markdown commands, their file; `evaluateTemplate` gets a `kete` runner and calls it instead of spawning | the interpolation runs inside the plugin's own template evaluation; no hook sees it |
| `core/test/config/command.test.ts` | `Global.node` in the test graph | the plugin now needs the global paths |
| `core/test/kete/job-spawn-sites.test.ts` | `kete/command-shell.ts` classified; `config/plugin/command.ts` no longer spawns | Kete-owned test |

**Sync checklist:** if upstream changes how command templates interpolate shell (the regex, the order of
`$ARGUMENTS` and shell, or adds its own permission check), keep every interpolation going through
`KeteCommandShell.interpolate`. If upstream adds new command sources, give them an origin.

## Symlink containment: instruction files and file tools (fix/instruction-symlinks)

An `AGENTS.md` is loaded (at start, and nested after a `read`) only when its real path is a non-secret
`.md` file inside the repository, or inside its own folder for folders above the repository
(`core/src/kete/instruction-files.ts`, the rule `kete/memory-files.ts` applies to `CLAUDE.md`).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/config/plugin/instruction.ts` | the project walk filters through `KeteInstructionFiles.allowed` (2 marked lines) | the walk resolves and reads in one step inside the plugin; a later transform would still have read the target |
| `core/src/tool/plugin/read.ts` | the nested walk filters the same way; `Option`, `os`, `Global` imports; the home folder from an optional `Global` (marked lines) | nested files go straight to `SessionInstructions.load`, with no hook in between |
| `core/src/file-access.ts` | `resolve` follows symlinks (`KeteRealPath.follow`): a path inside the workspace whose real path is outside (or a link loop) becomes external, and the `external_directory` boundary is the real folder (marked lines); skipped in job mode, whose confined file system refuses every symlink itself | every file tool (read, write, edit, patch, glob, grep) resolves here; a permission hook only sees the lexical folder |

**Sync checklist:** if upstream changes either walk, keep the filter on the found path (before `fs.resolve`
follows the link). If upstream changes `FileAccess.resolve`, keep the real-path decision before the
internal branch. Report upstream.

## A Session without a model runs its agent's model (fix/run-agent-model)

`kete run --agent <name>` creates a Session with no model, and upstream's runner then falls back to the
server default model even when the agent has its own. For a managed agent the gateway refuses that call
(`kete_agent_model_not_allowed`, ADR 0008); for any agent it silently runs the wrong model. The TUI avoids
it by choosing the agent's model on the client; `run` can't do the same reliably, because a fresh server
loads managed agents a few seconds after a folder's first request.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/session/context.ts` | `load` resolves the agent's model when the Session has none (marked block); the Session's own model still wins, and with neither the server default applies | the turn's model is resolved here from the Session alone; no hook sees the selected agent and the model together |

**Sync checklist:** if upstream changes how `SessionContext.load` picks the model, keep the order Session
model → agent model → server default. Report upstream.

## The TUI starts agents without a model on the server's default model (fix/tui-default-model)

Upstream's TUI picks the model for an agent without one of its own (Build, Plan) on the client: `--model`,
the config `model`, a recent model, then the first model in the catalog. It never asks the server for its
default model, so a signed-in CLI's platform default (`/api/v1/me` `default_model`, applied by the gateway
plugin's model transform) never reached the TUI, and Build and Plan started on whichever model the catalog
listed first, such as a direct OpenAI model picked up from `OPENAI_API_KEY`. `kete run` and the mini TUI
already use the server default.

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/context/local.tsx` | asks `model.default` (re-asked when the catalog changes) and uses it after recent models, before the first catalog model (marked lines) | the fallback order lives in this memo; no TUI plugin hook takes part in it |

**Sync checklist:** if upstream changes `fallbackModel`, keep the order `--model` → config `model` →
recent → server default → first catalog model. Report upstream.

## Upstream v2.1.4 sync (upstream/v2.1.4)

Patches that changed shape in the v2.0.16 → v2.1.4 sync, beyond the rows updated above.

| File | Change | Why |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Upstream's `TodoTool.Plugin` (and its import) is commented out | v2.1.4 added its own `todowrite` tool; `KeteTodo` already registers one with that name plus the `kete.todo` RPC the TUI and VS Code read. **Follow-up:** compare the two and drop one |
| `tui/src/plugin/builtins.ts` | Upstream's `SidebarTodo` is not registered | `KeteTodo` shows the task list; two lists would show. Same follow-up |
| `core/src/config/normalize.ts` | Import; both policy lists (`experimental.policies`, top-level `policies`) go through `KetePolicyCompat.upgrade` before decoding | v2.1.4 renamed the action `permission` to `tool.use` and drops any other action, which would turn Kete's documented `hooks:*`/`sandbox_off:*` denies (and users' own) off. **Sync checklist:** if `decodeList` or `ConfigPolicy.Info` changes, keep both calls |
| `core/test/config/normalization.test.ts` | The "drops unsupported policy actions" case expects `permission` to read as `tool.use`; only the unknown action drops | the test now states Kete's behaviour (kete/policy-compat.ts) |
| `core/src/config/plugin/instruction.ts` | Configured `instructions`: URLs that offline mode blocks aren't fetched (`KeteOffline.blocks`); a project-relative entry's matches go through `KeteInstructionFiles.allowed` (no symlink out of the project) | v2.1.4 started loading `instructions`; a project's entries that leave it (URLs, absolute, `~`, `..`) also wait for folder trust (`instructionLeaves`, util/src/kete/folder-trust.ts) |
| `core/src/plugin/provider/opencode.ts` | In offline mode the kept Console config drops `voice` (v2.2.5: voice moved to `core/src/voice.ts`; see that sync) | the snapshot is kept as is when offline, and v2.1.4's hosted voice would still reach the Console |
| `core/test/plugin/provider-opencode.test.ts` | Marked test: offline mode withdraws hosted voice | covers the row above |
| `server/src/handlers/server.ts` | Import; the expired-pairing page names `${Brand.cliName} pair` | new upstream browser text the leak check doesn't scan |
| `cli/src/commands/handlers/mcp/auth.ts`, `core/src/plugin/provider/chatgpt.ts`, `tui/src/config/index.tsx` | New upstream strings through `Brand` (the `kete mcp add` hint and config file name, the name ChatGPT shows for the connection, the release-highlights setting) | user-facing text says Kete Code |
| `core/src/tool/plugin/webfetch.ts`, `core/src/config/plugin/command.ts`, `tui/src/component/prompt/index.tsx`, `cli/src/index.ts` | A helper or import our patches leave unused is commented out (upstream's direct `execute`; `ChildProcess`; `EmptyBorder`/`SplitBorder`; `Updater`) | `bun check` reports unused code; deleting the lines couldn't carry a marker |
| `app/src/new-session/view.tsx` | `NewSessionTips` is exported | Kete's layout doesn't render it, and the unused check would otherwise fail; exporting is the smallest marked edit |
| `core/src/permission.ts` | The request's metadata copy goes through `KeteSandboxActions.linked(copy, original)` | v2.1.4 copies a request's metadata (dropping undefined values); the shell tool hands the sandbox its original, so the "person approved" and policy marks set on the copy must reach it (kete/sandbox/actions.ts). Without it, `kete.sandbox.network: "approved"` never let an approved command use the network |
| `server/src/handlers/debug.ts` | Import; the heap-dump endpoint refuses in job mode | a snapshot holds the job's secrets and the endpoint writes it wherever the caller names, the working tree included |
| `tui/src/logo.ts`, `tui/src/component/go-upsell-art.ts` | `openCodeGo` holds OpenCode Go's own "GO" mark; the upsell art imports it instead of `go` | Kete's `go` patch draws the Kete mark, which v2.1.4's OpenCode Go upsell would otherwise show |
| `server/src/auth.ts` | The password comparison in `authorized` uses `KeteConstantTime.equal`; upstream's new session tokens (`verifySession`) already use `timingSafeEqual` | upstream compares the password with `===` again |
| `cli/test/acp/subprocess.ts` | `spawn(extraEnv)` and `...extraEnv` kept | upstream dropped them with the only test that used them; that test moved to `cli/test/kete/acp-initialize-auth.subprocess.test.ts` (Kete agent name, auth secret never echoed) |
| `tui/src/component/prompt/index.tsx` | The status line row replaces the footer label; the old `props.hint` fallback is gone | upstream removed the `hint` prop |
| `tui/src/component/dialog-model.tsx` | `dialogFields` and `localFooter` on upstream's new rows (favorites, free group, detail); unreachable local servers after the free group | upstream rewrote the picker |
| `app/src/settings/about/about.tsx` | The wordmark font licence line sits after upstream's new third-party notices button | both kept |
| `CHANGELOG.md` | Kept Kete's | upstream now commits a root `CHANGELOG.md` of OpenCode notes, read only by its own `script/publish.ts` (never run here) |
| `cli/script/build.ts` | Kete defines kept next to upstream's `OPENCODE_RELEASE_HIGHLIGHTS` | highlights are embedded only when `OPENCODE_RELEASE_NOTES` is set at build time, which Kete's release does not do. **Follow-up:** compare upstream's highlights view with `/release-notes` and drop one (Release notes sync checklist) |
| `kete-{tools,vscode,harness-plugin}/package.json` | `@typescript/native-preview` pinned to `7.0.0-dev.20251207.1` instead of `catalog:` | upstream removed it from the catalog (typecheck is now `bun check`, TypeScript 6). **Follow-up:** move these packages to `bun check` |

Toolchain: v2.1.4 needs Bun 1.4.4 (`packageManager`) and Effect's moved modules (`effect/http`, `effect/cli`,
`effect/process`; `Flag.Boolean`/`String`/`Literals`). Kete-owned code was updated to match in the same PR.

### Context breakdown (feature/context-breakdown)

`/context` shows how much of the context window each part of a session's request takes. The logic is Kete-owned
(`core/src/kete/context-breakdown.ts`, `schema/src/kete/context.ts`, `tui/src/kete/context.tsx`); it needs five
small edits where no extension point exists.

| File | Change | Why no seam works |
| ---- | ------ | ----------------- |
| `core/src/plugin/internal.ts` | Import; `KeteContextBreakdown.Service` in `services`, its `.node` in `requirements`; `KeteContextBreakdown.Plugin` last in `post` | A plugin reaches only what is in the plugin requirements, and `SessionContext` and `Database` are not; registering a core plugin always edits this file (as `KeteFolderTrust.Service`). Last in `post`, so its read-only `context` hook sees what every other hook added |
| `core/src/codemode/catalog.ts` | `CHARACTERS_PER_TOKEN` is exported | One token estimate for the catalog and the breakdown, not a copy |
| `tui/src/plugin/builtins.ts` | Import and entry for `KeteContext` | The builtin plugin list |
| `tui/test/fixture/tui-client.ts` | Answers `/api/rpc/kete.context/get` | The fixture throws on any request it doesn't know |
| `tui/test/session-panel.test.tsx` | The diff-plugin test waits for `opencode.diffs` after typing the filter, not before | With Kete's builtin plugins the unfiltered list pushes that row below the fold; the test still checks the row appears |

When syncing upstream: check that `Instructions.combine` still keeps each source's `key`, that `SessionHistory.preview`
is still read-only, and that `Tool.snapshot` still drops Code Mode when `execute` is wholly denied.

## Upstream v2.2.5 sync (upstream/v2.2.5)

Patches that changed shape in the v2.1.4 → v2.2.5 sync, beyond the rows updated above.

| File | Change | Why |
| --- | --- | --- |
| `cli/src/services/server-connection.ts`, `cli/src/commands/handlers/run.ts`, `cli/src/commands/commands.ts` | Offline mode and `--trust-project-config` read `--server`/`--standalone` from upstream's new global flags (`Server`, `Standalone`), not only the arguments; `run` keeps upstream's error reporting | v2.2 made both global flags, so a flag given before the subcommand would otherwise bypass the offline refusal and the run-trust check |
| `core/src/file-access.ts` | `FSUtil.Service` kept (with its node) for `KeteRealPath`; the boundary type comes from upstream's `Environment.typeFollowing` on the real path | upstream moved this file to the `Environment` file service |
| `core/src/config.ts` | Upstream's integration documents and its `integration.use` lockdown run inside Kete's folder-trust `assemble`, in upstream's order | v2.2 adds integration documents to the config layers; the gate still wraps every layer |
| `core/src/session.ts` | An explicit location wins over the parent's, canonicalised as upstream now does | both kept |
| `core/src/shell/parse.ts` | Upstream's rewritten scanner; `KeteShellDirectory`'s implicit directories after each directory command (after a `builtin`/`command` wrapper, only the `cd` words) | v2.2 removed the legacy scanner and the `portable_shell_scanner` flag |
| `core/src/tool/plugin/webfetch.ts` | Upstream's new redirect-following `execute` commented out; `MAX_REDIRECTS` is `KeteWebRedirect.MAX_REDIRECTS`; `KeteWebRedirect.follow` now also gets upstream's per-hop deny check (`assertNotDenied`) | upstream now checks every hop against the rules but never asks; Kete keeps both: every hop checked, another origin asked |
| `core/src/kete/shell-directory.ts` | A `$` or backtick the tokenizer read as literal (single quotes, `\$`) is a folder name, not "anywhere" | upstream's new tests showed the over-ask (`cd '../$literal'`) |
| `core/src/plugin/provider/opencode.ts` | Offline mode keeps the last Console config and makes no request, on upstream's new `remote` snapshot; voice moved out of this file | upstream's refactor |
| `core/src/voice.ts` | Import; offline mode never starts OpenCode's hosted GPT-Live | hosted voice moved here from the Console provider in v2.2 |
| `core/test/voice.test.ts`, `core/test/plugin/provider-opencode.test.ts` | Marked tests: offline voice refusal; offline mode loads no Console config | replace the v2.1.4 voice test, whose code moved |
| `core/src/kete/hooks.ts`, `core/src/kete/lsp.ts` | An organization's policies come from integration documents in the config entries | v2.2 removed `ManagedPolicy.Service`; the Console's statements now arrive as `ConfigIntegration.Document`s |
| `core/src/artifact.ts`, `server/src/handlers/persistent-pty.ts`, `core/src/plugin/provider/claude-agent/**` | New upstream strings (including the Claude Code harness's system prompt and errors) through `Brand.displayName` | the leak check |
| `app/src/new-session/view.tsx` | Upstream's view with Kete's panel: `KeteNewSessionLayout`'s footer holds the composer and upstream's new `NewSessionLocation`; the wordmark, its brick breaker and their imports are commented out | v2.2 replaced the project/workspace selectors Kete's footer used |
| `app/src/new-session/wordmark.tsx` | Upstream's, unpatched | Kete's panel doesn't render it any more |
| `app/src/providers/models/select-dialog.tsx` | Kete's local-model badges, group titles and unreachable servers on upstream's rewritten dialog | upstream rewrite |
| `app/src/providers/connect/dialog.tsx` | `POPULAR` leaves out OpenCode Zen/Go (ADR 0003), as the TUI does | upstream replaced the `featured` list and the "Recommended" tag |
| `app/src/runtime/i18n/language.tsx` | `brandDictionary` on upstream's flat dictionaries | upstream stopped flattening |
| `app/src/kete/vscode-host.tsx` | `projects.add` (registers the folder and marks it used) instead of `open` + `touch` | upstream removed `open` |
| `ui/src/theme/context.tsx` | `oc2Theme` is exported for `ui/src/theme/kete/theme.test.ts` | upstream deleted `default-themes.ts`, the registry the test checked |
| `tui/src/kete/folder-trust.ts` | A server-reported local plugin is checked and loaded by its own path | the server now reports the plugin directory itself (v2.2 GUI plugins) |
| `tui/src/component/prompt/metadata.tsx`, `tui/src/component/dialog-model.tsx`, `tui/src/context/theme.tsx` | Kete's fields beside upstream's new `limit`, `usage` and `newDesigns()` arguments | both kept |
| `.github/CODEOWNERS` | Upstream's new owner lines kept, commented out | Kete's maintainers own the repository |
| `.github/workflows/{check-bot-scope,check-process-daemon,release-dry-run,release-process-daemon}.yml` | `pull_request` triggers commented out (`release-dry-run` becomes manual only) | new upstream workflows start enabled and can only be disabled once they are on `main`; without this the sync PR itself would have run them, upstream's release pipeline included |
| `.github/workflows/{check-test,check-nix,triage-contributor,triage-pr-standards,triage-close-issues,triage-close-prs,triage-compliance-close,nightly-beta}.yml` | Manual only (`workflow_dispatch`); the original `on:` block kept as a comment | renamed in v2.2 (so the sync report's new-workflow list missed them): `pull_request_target` would run for fork PRs with secrets once on `main`, and the schedules would close issues and PRs. Disable all 15 new workflow files after merging |
| `packages/kete-tools/leak-allowlist.txt` | OpenCode Console, OpenCode Go and hosted GPT-Live names in `console-access.ts`, `usage-limits.ts`, `voice.ts`, `tui/src/component/usage.tsx` | those hosted services' product names (opt-in) |

New upstream tests that assume upstream's narrower `cd` handling expect Kete's extra directories (home for a bare `cd`, the
root for `cd -`, `~+`/`~N`/`~user`, globs, braces and variables), marked: `core/test/shell-parse.test.ts`,
`core/test/shell-parse-compatibility.test.ts`. New tests that write `opencode.json` or assert OpenCode names use `Brand`:
`core/test/config/config.test.ts`, `server/test/schedule.test.ts`, `server/test/persistent-pty.test.ts`,
`cli/test/server-connection.test.ts`, `core/test/plugin/provider/claude-agent/claude/tools.test.ts`. Job mode's
inventories classify upstream's new file-access and spawn sites (`core/test/kete/job-{fs,spawn}-sites.test.ts`).

Tests that assert upstream's removed code were retargeted, not dropped: the legacy shell scanner's cases run once
(`core/test/kete/shell-directory.test.ts`); the Vercel provider plugin was removed upstream, so its attribution case
went with it (`core/test/kete/attribution.test.ts`).

## Desktop sign-in (feature/desktop-sign-in)

Sign in and out from the desktop app and the web UI: the `kete.account` plugin RPC runs `kete login
--no-browser` / `kete logout` as a child process (`core/src/kete/account.ts`, `util/src/kete/login-child.ts`,
`schema/src/kete/account.ts`). The Settings -> Account page is a GUI plugin (`gui-plugins/src/kete/account/`);
the new-session prompt is `app/src/kete/account-prompt-card.tsx` (state in `account-prompt-state.ts`). The RPC uses the generic plugin RPC route, so
there is no protocol or client regeneration. `Brand.urls.platform` now defaults to the production platform.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteAccount.Plugin` after `KeteShare.Plugin` | internal plugin registration list |
| `server/src/process.ts` | Import; `KeteAccountGate.middleware(...)` listed before `KeteLocalGuard` in the pipe, so it runs inside the guard | a plugin RPC handler never sees its caller, so only the server can refuse credential-changing methods unless it is loopback-only, not on a socket, with no tunnel and not in a remote session; `ServerProcess.start` takes no middleware list (`transform` belongs to the web UI) |
| `gui-plugins/src/renderer.ts` | Import; the `kete-account` entry in `compose` | the built-in GUI plugin list; the alternative was editing the app's settings pages, route, shell, search and i18n |
| `gui-plugins/src/main.ts` | Import; `"kete-account": keteAccount` in `compose` | main lists every built-in so its id stays reserved and the desktop enables it; the plugin has no main entry |
| `gui-plugins/README.md` | The two quoted `builtins` blocks include the `kete-account` lines | `script/sdk-docs.ts` (in lint) requires the quoted blocks to match `src/main.ts` and `src/renderer.ts` |

**Sync checklist:** if upstream gives `ServerProcess.start` a middleware seam, move the gate to it. If it
changes `Rpc` routing (`/api/rpc/:rpcID/:method`), update `KeteAccountGate.gated`. Tests:
`server/test/kete/account-gate.test.ts`, `core/test/kete/account.test.ts`.

## Desktop app (feature/desktop-phase0)

The Electron app as Kete Code (docs/desktop.md). Identity values come from `util/src/kete/desktop.ts`
(`KeteDesktop`) and `Brand`; Kete code lives in `desktop/src/main/kete/` and `desktop/script/kete-*`.

| File | Change | Why |
| --- | --- | --- |
| `desktop/electron-builder.config.ts` | App IDs, product names, `kete://`, `kete-desktop-*` artifacts and `kete` deb/rpm from `KeteDesktop`; `publish` from `KeteDesktop.updateFeeds` (none yet); Kete Code author metadata; prod uses the ICNS (no Icon Composer package); OpenCode's legacy launcher commented out | identity, and no update checks against OpenCode's servers |
| `desktop/electron-builder.config.test.ts` | Expects Kete Code's IDs, no feed, no legacy launcher, the ICNS | tests the rows above |
| `desktop/package.json` | `@opencode/util` dev dependency | `Brand` and `KeteDesktop` |
| `desktop/package.json` | `@playwright/test` dev dependency (`catalog:`) | `e2e/kete/electron.ts` drives the packaged app with Playwright's `_electron` |
| `desktop/script/utils.ts` | `@ketecode/cli-<platform>` packages (`latest`/`next`) named lazily, each target's build directory, the `kete` binary | bundles Kete Code's CLI; electron.vite.config.ts loads this file under Node, which can't resolve util's `.js` specifiers |
| `desktop/script/build.ts` | The local CLI's directory; `next` for beta | as above |
| `desktop/script/pack.ts` | No `app-update.yml` without a feed; `kete-desktop-*` names | updates off |
| `desktop/script/copy-metainfo.ts`, `desktop/script/dev-electron.ts` | Kete Code's metainfo and dev bundle | identity |
| `desktop/src/main/constants.ts` | Names and IDs from `KeteDesktop` | identity |
| `desktop/src/main/windows/{early,appearance}.ts`, `desktop/src/renderer/index.html` | Window titles | identity |
| `desktop/src/main/lifecycle/{environment,index,deep-link}.ts`, `deep-link.test.ts` | The `kete://` scheme | identity |
| `desktop/src/main/native/logging.ts` | Debug export name; server logs under `Brand.appDirectory` | the runtime logs there |
| `desktop/src/main/service/background-service.ts`, `sidecar-probe.ts` | The service file in Kete Code's state directory (`kete/service-file.ts`) | the shared client defaults to OpenCode's |
| `desktop/src/main/service/desktop-cli.ts` | "Install CLI" points to npm/Homebrew; upstream's installer (and its import) commented out | it installs OpenCode's `opencode` |
| `desktop/src/renderer/platform/notifications.ts` | No remote notification icon | it loaded from opencode.ai |
| `gui-plugins/src/updater/main.ts` | Updates only with a feed (`KeteDesktop.updatesEnabled`) | no feed yet |
| `app/src/app.tsx`, `app/src/session/route.tsx` | The window title (`<Title>`) is `Brand.displayName`, and a session's `<name> · Kete Code` | the web UI sets the desktop window's title at runtime |
| `desktop/src/main/lifecycle/{environment,configure}.ts`, `desktop/script/dev.ts` | The variables the desktop sets for the runtime also get their `KETE_*` names (`kete/runtime-env.ts`) | `kete` drops inherited `OPENCODE_*` variables in a top-level process; without this the dev service reported version `local` and never matched |
| `desktop/src/main/service/background-service.ts` | In an unpackaged dev run, `--cors` for electron-vite's renderer origin | the runtime's local guard refuses other localhost origins; a packaged app's `oc://renderer` is trusted already |
| `desktop/icons/**` | Regenerated by `script/kete-icons.ts` from `assets/brand` | Kete Code's icons |

Icon files regenerated by `desktop/script/kete-icons.ts` (they can't hold markers):

<details><summary>154 files</summary>

- `desktop/icons/beta/128x128.png`
- `desktop/icons/beta/128x128@2x.png`
- `desktop/icons/beta/32x32.png`
- `desktop/icons/beta/64x64.png`
- `desktop/icons/beta/Square107x107Logo.png`
- `desktop/icons/beta/Square142x142Logo.png`
- `desktop/icons/beta/Square150x150Logo.png`
- `desktop/icons/beta/Square284x284Logo.png`
- `desktop/icons/beta/Square30x30Logo.png`
- `desktop/icons/beta/Square310x310Logo.png`
- `desktop/icons/beta/Square44x44Logo.png`
- `desktop/icons/beta/Square71x71Logo.png`
- `desktop/icons/beta/Square89x89Logo.png`
- `desktop/icons/beta/StoreLogo.png`
- `desktop/icons/beta/android/mipmap-hdpi/ic_launcher.png`
- `desktop/icons/beta/android/mipmap-hdpi/ic_launcher_foreground.png`
- `desktop/icons/beta/android/mipmap-hdpi/ic_launcher_round.png`
- `desktop/icons/beta/android/mipmap-mdpi/ic_launcher.png`
- `desktop/icons/beta/android/mipmap-mdpi/ic_launcher_foreground.png`
- `desktop/icons/beta/android/mipmap-mdpi/ic_launcher_round.png`
- `desktop/icons/beta/android/mipmap-xhdpi/ic_launcher.png`
- `desktop/icons/beta/android/mipmap-xhdpi/ic_launcher_foreground.png`
- `desktop/icons/beta/android/mipmap-xhdpi/ic_launcher_round.png`
- `desktop/icons/beta/android/mipmap-xxhdpi/ic_launcher.png`
- `desktop/icons/beta/android/mipmap-xxhdpi/ic_launcher_foreground.png`
- `desktop/icons/beta/android/mipmap-xxhdpi/ic_launcher_round.png`
- `desktop/icons/beta/android/mipmap-xxxhdpi/ic_launcher.png`
- `desktop/icons/beta/android/mipmap-xxxhdpi/ic_launcher_foreground.png`
- `desktop/icons/beta/android/mipmap-xxxhdpi/ic_launcher_round.png`
- `desktop/icons/beta/dock.png`
- `desktop/icons/beta/icon.icns`
- `desktop/icons/beta/icon.ico`
- `desktop/icons/beta/icon.png`
- `desktop/icons/beta/ios/AppIcon-20x20@1x.png`
- `desktop/icons/beta/ios/AppIcon-20x20@2x-1.png`
- `desktop/icons/beta/ios/AppIcon-20x20@2x.png`
- `desktop/icons/beta/ios/AppIcon-20x20@3x.png`
- `desktop/icons/beta/ios/AppIcon-29x29@1x.png`
- `desktop/icons/beta/ios/AppIcon-29x29@2x-1.png`
- `desktop/icons/beta/ios/AppIcon-29x29@2x.png`
- `desktop/icons/beta/ios/AppIcon-29x29@3x.png`
- `desktop/icons/beta/ios/AppIcon-40x40@1x.png`
- `desktop/icons/beta/ios/AppIcon-40x40@2x-1.png`
- `desktop/icons/beta/ios/AppIcon-40x40@2x.png`
- `desktop/icons/beta/ios/AppIcon-40x40@3x.png`
- `desktop/icons/beta/ios/AppIcon-512@2x.png`
- `desktop/icons/beta/ios/AppIcon-60x60@2x.png`
- `desktop/icons/beta/ios/AppIcon-60x60@3x.png`
- `desktop/icons/beta/ios/AppIcon-76x76@1x.png`
- `desktop/icons/beta/ios/AppIcon-76x76@2x.png`
- `desktop/icons/beta/ios/AppIcon-83.5x83.5@2x.png`
- `desktop/icons/dev/128x128.png`
- `desktop/icons/dev/128x128@2x.png`
- `desktop/icons/dev/32x32.png`
- `desktop/icons/dev/64x64.png`
- `desktop/icons/dev/Square107x107Logo.png`
- `desktop/icons/dev/Square142x142Logo.png`
- `desktop/icons/dev/Square150x150Logo.png`
- `desktop/icons/dev/Square284x284Logo.png`
- `desktop/icons/dev/Square30x30Logo.png`
- `desktop/icons/dev/Square310x310Logo.png`
- `desktop/icons/dev/Square44x44Logo.png`
- `desktop/icons/dev/Square71x71Logo.png`
- `desktop/icons/dev/Square89x89Logo.png`
- `desktop/icons/dev/StoreLogo.png`
- `desktop/icons/dev/android/mipmap-hdpi/ic_launcher.png`
- `desktop/icons/dev/android/mipmap-hdpi/ic_launcher_foreground.png`
- `desktop/icons/dev/android/mipmap-hdpi/ic_launcher_round.png`
- `desktop/icons/dev/android/mipmap-mdpi/ic_launcher.png`
- `desktop/icons/dev/android/mipmap-mdpi/ic_launcher_foreground.png`
- `desktop/icons/dev/android/mipmap-mdpi/ic_launcher_round.png`
- `desktop/icons/dev/android/mipmap-xhdpi/ic_launcher.png`
- `desktop/icons/dev/android/mipmap-xhdpi/ic_launcher_foreground.png`
- `desktop/icons/dev/android/mipmap-xhdpi/ic_launcher_round.png`
- `desktop/icons/dev/android/mipmap-xxhdpi/ic_launcher.png`
- `desktop/icons/dev/android/mipmap-xxhdpi/ic_launcher_foreground.png`
- `desktop/icons/dev/android/mipmap-xxhdpi/ic_launcher_round.png`
- `desktop/icons/dev/android/mipmap-xxxhdpi/ic_launcher.png`
- `desktop/icons/dev/android/mipmap-xxxhdpi/ic_launcher_foreground.png`
- `desktop/icons/dev/android/mipmap-xxxhdpi/ic_launcher_round.png`
- `desktop/icons/dev/dock.png`
- `desktop/icons/dev/icon.icns`
- `desktop/icons/dev/icon.ico`
- `desktop/icons/dev/icon.png`
- `desktop/icons/dev/ios/AppIcon-20x20@1x.png`
- `desktop/icons/dev/ios/AppIcon-20x20@2x-1.png`
- `desktop/icons/dev/ios/AppIcon-20x20@2x.png`
- `desktop/icons/dev/ios/AppIcon-20x20@3x.png`
- `desktop/icons/dev/ios/AppIcon-29x29@1x.png`
- `desktop/icons/dev/ios/AppIcon-29x29@2x-1.png`
- `desktop/icons/dev/ios/AppIcon-29x29@2x.png`
- `desktop/icons/dev/ios/AppIcon-29x29@3x.png`
- `desktop/icons/dev/ios/AppIcon-40x40@1x.png`
- `desktop/icons/dev/ios/AppIcon-40x40@2x-1.png`
- `desktop/icons/dev/ios/AppIcon-40x40@2x.png`
- `desktop/icons/dev/ios/AppIcon-40x40@3x.png`
- `desktop/icons/dev/ios/AppIcon-512@2x.png`
- `desktop/icons/dev/ios/AppIcon-60x60@2x.png`
- `desktop/icons/dev/ios/AppIcon-60x60@3x.png`
- `desktop/icons/dev/ios/AppIcon-76x76@1x.png`
- `desktop/icons/dev/ios/AppIcon-76x76@2x.png`
- `desktop/icons/dev/ios/AppIcon-83.5x83.5@2x.png`
- `desktop/icons/prod/128x128.png`
- `desktop/icons/prod/128x128@2x.png`
- `desktop/icons/prod/32x32.png`
- `desktop/icons/prod/64x64.png`
- `desktop/icons/prod/Square107x107Logo.png`
- `desktop/icons/prod/Square142x142Logo.png`
- `desktop/icons/prod/Square150x150Logo.png`
- `desktop/icons/prod/Square284x284Logo.png`
- `desktop/icons/prod/Square30x30Logo.png`
- `desktop/icons/prod/Square310x310Logo.png`
- `desktop/icons/prod/Square44x44Logo.png`
- `desktop/icons/prod/Square71x71Logo.png`
- `desktop/icons/prod/Square89x89Logo.png`
- `desktop/icons/prod/StoreLogo.png`
- `desktop/icons/prod/android/mipmap-hdpi/ic_launcher.png`
- `desktop/icons/prod/android/mipmap-hdpi/ic_launcher_foreground.png`
- `desktop/icons/prod/android/mipmap-hdpi/ic_launcher_round.png`
- `desktop/icons/prod/android/mipmap-mdpi/ic_launcher.png`
- `desktop/icons/prod/android/mipmap-mdpi/ic_launcher_foreground.png`
- `desktop/icons/prod/android/mipmap-mdpi/ic_launcher_round.png`
- `desktop/icons/prod/android/mipmap-xhdpi/ic_launcher.png`
- `desktop/icons/prod/android/mipmap-xhdpi/ic_launcher_foreground.png`
- `desktop/icons/prod/android/mipmap-xhdpi/ic_launcher_round.png`
- `desktop/icons/prod/android/mipmap-xxhdpi/ic_launcher.png`
- `desktop/icons/prod/android/mipmap-xxhdpi/ic_launcher_foreground.png`
- `desktop/icons/prod/android/mipmap-xxhdpi/ic_launcher_round.png`
- `desktop/icons/prod/android/mipmap-xxxhdpi/ic_launcher.png`
- `desktop/icons/prod/android/mipmap-xxxhdpi/ic_launcher_foreground.png`
- `desktop/icons/prod/android/mipmap-xxxhdpi/ic_launcher_round.png`
- `desktop/icons/prod/dock.png`
- `desktop/icons/prod/icon.icns`
- `desktop/icons/prod/icon.ico`
- `desktop/icons/prod/icon.icon/Assets/icon.png`
- `desktop/icons/prod/icon.png`
- `desktop/icons/prod/ios/AppIcon-20x20@1x.png`
- `desktop/icons/prod/ios/AppIcon-20x20@2x-1.png`
- `desktop/icons/prod/ios/AppIcon-20x20@2x.png`
- `desktop/icons/prod/ios/AppIcon-20x20@3x.png`
- `desktop/icons/prod/ios/AppIcon-29x29@1x.png`
- `desktop/icons/prod/ios/AppIcon-29x29@2x-1.png`
- `desktop/icons/prod/ios/AppIcon-29x29@2x.png`
- `desktop/icons/prod/ios/AppIcon-29x29@3x.png`
- `desktop/icons/prod/ios/AppIcon-40x40@1x.png`
- `desktop/icons/prod/ios/AppIcon-40x40@2x-1.png`
- `desktop/icons/prod/ios/AppIcon-40x40@2x.png`
- `desktop/icons/prod/ios/AppIcon-40x40@3x.png`
- `desktop/icons/prod/ios/AppIcon-512@2x.png`
- `desktop/icons/prod/ios/AppIcon-60x60@2x.png`
- `desktop/icons/prod/ios/AppIcon-60x60@3x.png`
- `desktop/icons/prod/ios/AppIcon-76x76@1x.png`
- `desktop/icons/prod/ios/AppIcon-76x76@2x.png`
- `desktop/icons/prod/ios/AppIcon-83.5x83.5@2x.png`

</details>

## Desktop shell redesign (feature/desktop-shell-redesign)

The desktop/web shell: a sidebar of recent sessions and projects, a composer-first home, a Build | Plan
switch, softer surfaces. Kete code is in `app/src/kete/` (`sidebar/`, `home.tsx`, `shell-defaults.ts`,
`composer-controls.tsx`, `panel*.tsx`, `panel.css`, `tokens.css`) and `ui/src/theme/kete/theme.ts`.

| File | Change | Why no seam |
| --- | --- | --- |
| `app/src/shell/titlebar/titlebar.tsx` | Import; a `Show` wrapped around the vertical sidebar's nav and tab strip, rendering `KeteSidebar` when `tabLayout` is `vertical` (the wrapped lines are not re-indented) | the sidebar body is portalled from inside the titlebar; its header row, collapse, resize and shortcut stay upstream's |
| `app/src/settings/model.tsx` | Import; the `tabLayout` default is `keteDefaultTabLayout()` (vertical outside an editor host) | the default lives in one literal |
| `app/src/shell/routes/routes.tsx` | Import (replaces `Home`); `/` renders `KeteHome`, which opens a draft and renders upstream's `Home` for `/?view=sessions` | the route table |
| `app/src/settings/model.test.ts` | The empty-document defaults expect `tabLayout: "vertical"` (marked) | the default changed above; the test runs outside an editor host |
| `app/src/new-session/view.tsx` | Inside the existing Kete block: a `data-kete="home-controls"` wrapper around the location row and `KeteModeToggle placement="under"` (the location lines keep their indentation) | the panel layout is already patched here |
| `app/src/composer/composer.tsx` | Import; `KeteAgentSwitch` (Build \| Plan) above the editor, one marked line | the shared composer, so new sessions and existing sessions both get the switch; it sits beside the existing Kete docks and `kete` slot |

**Sync checklist:** if upstream changes the vertical sidebar's portal (`titlebar.tsx`), re-wrap the nav and tab
strip. If it adds a top-level route or changes `currentRoute` (`shell/state/layout.tsx`), keep `/?view=sessions`
a `home` route. Tests: `app/src/kete/sidebar/records.test.ts`, `shell-defaults.test.ts`, `panel-layout.test.ts`, `mode.test.ts`,
`ui/src/theme/kete/theme.test.ts`, and the story component tests `app/component-tests/kete-shell.spec.ts`
(stories in `app/src/kete/shell.stories.tsx`).

## WS0 handshake (feature/desktop-handshake)

The app refuses a server whose `kete.handshake` protocol differs from its own (schema `KeteHandshakeRpc.PROTOCOL`),
or that has no `kete.handshake` RPC, and shows the incompatible panel on every route except Settings.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | imports and registers `KeteHandshake.Plugin` (marked lines) | the internal plugin list is the only registration point |
| `app/src/runtime/server/health.ts` | `checkServerHealth` hoists the client and chains `KeteHandshake.check` after `server.info`; a mismatch returns `incompatible: true` | the check belongs in the probe so every consumer of `ServerHealth` sees it |
| `app/src/runtime/server/health.test.ts` | its fake `fetch` answers the handshake path; the expected requests gain it | the probe now makes a second request |
| `app/src/shell/shell.tsx` | wraps the routed content in `<KeteIncompatibleGate>` (marked) | the app-wide cover has to sit inside `<main>`; no shell slot exists there |
| `app/e2e/utils/mock-server.ts` | `rpcCall` answers `kete.handshake.get` | else every e2e scenario shows the incompatible panel |

**Sync checklist:** keep the handshake call after `server.info` in `checkServerHealth`, and keep the gate mounted inside `<main>`.
The same plugin also serves `kete.modes/list` (WS1 mode profiles, `core/src/kete/modes.ts`), so it needs no extra `internal.ts` edit.
Tests: `schema/test/kete/handshake.test.ts`, `schema/test/kete/modes.test.ts`, `core/test/kete/modes.test.ts`, `server/test/kete/handshake.test.ts`, `app/src/kete/handshake.test.ts`,
`app/src/kete/incompatible-gate-state.test.ts`, `app/component-tests/kete-shell.spec.ts`.

## WS0 sidecar supervision (feature/desktop-sidecar-supervision)

The desktop main process watches the runtime service (authenticated `GET /api/info` about once a second). After 2
failed checks it restarts it through the shared `reconnect` (single-flight, exponential backoff 0.5 s to 30 s) and
tells every window with `KeteSidecarRestarting` / `KeteSidecarReady { url }`; the renderer shows a notice and a
"restarted" toast and updates its sidecar when the origin changed.

| File | Change | Why no seam |
| --- | --- | --- |
| `desktop/src/main/desktop.ts` | imports and provides `KeteSidecarSupervision.layer` between `Ipc.layer` and `BackgroundService.layer` (marked) | the layer stack is the only place to decorate `BackgroundService` |
| `desktop/src/shared/ipc-rpc/events.ts` | imports the two events and adds them to the `DesktopEvent` union (marked) | the union is closed; the IPC stream only carries members of it |
| `desktop/src/renderer/desktop-app.tsx` | imports and mounts `<KeteSidecarStatus>` inside `AppInterface` (marked) | no slot for extra renderer components there |
| `app/src/runtime/i18n/en.ts` | two `toast.kete.sidecar.*` keys (marked); other locales fall back to `en` | the dictionary is one flat object |

**Sync checklist:** keep the provide order in `desktop.ts` (supervision directly above `BackgroundService.layer`, so
`Ipc.layer` sees the decorated service), keep both union entries, keep the status component mounted inside `AppInterface`.
Tests: `desktop/src/main/kete/sidecar-watcher.test.ts`, `sidecar-watcher.integration.test.ts`,
`desktop/src/shared/kete/sidecar-events.test.ts`, `desktop/src/renderer/kete/sidecar-status-state.test.ts`.

## WS0 packaged smoke (feature/desktop-packaged-smoke)

`packages/desktop/script/kete-packaged-smoke.ts` runs the packed app under `OPENCODE_DESKTOP_TEST_ROOT`. Upstream's
`preferApplicationEnvironment` deletes `XDG_STATE_HOME` unless the login shell sets it, and on Windows it reads no
shell, so the test root's state dir was always dropped: the desktop then looked under Electron's profile folder and
the runtime under `USERPROFILE`, and they never found each other's registration.

| File | Change | Why no seam |
| --- | --- | --- |
| `desktop/src/main/lifecycle/environment.ts` | the `delete process.env.XDG_STATE_HOME` line also requires no test root (marked) | the deletion is inline in the env setup |

**Sync checklist:** if upstream changes how the desktop picks `XDG_STATE_HOME`, keep a test root's state dir intact.

## MCP resource mentions (feature/mcp-resource-mentions)

The TUI's `@` menu lists MCP resources (`tui/src/kete/mcp-mentions.ts`) and attaches a picked one as a
`kete-mcp:` file (`util/src/kete/mcp-mention.ts`); `core/src/kete/mcp-mentions.ts` reads it into the
prompt in the `session.prompt` hook, before upstream materializes attachments.

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/component/prompt/autocomplete.tsx` | Import; a marked memo of resource options, and one marked line adding them to the `@` options | the `@` option list is built inline in the component |
| `core/src/plugin/internal.ts` | Import; `KeteMcpMentions.Plugin` after `KeteHooks.Plugin` in `pre` | internal plugin registration list |

**Sync checklist:** if upstream's TUI adds MCP resources to `@` itself (its web app autocompletes them),
drop ours. If `SessionPrompt.prepare` stops running the `prompt` hook before materializing attachments,
the `kete-mcp:` files fail the prompt: move the expansion.

## Output styles (feature/output-styles)

`core/src/kete/output-styles.ts` adds `kete.outputStyle`'s text (a built-in style or the user's
`output-styles/<name>.md`) to the system prompt in the `context` hook; no upstream prompt changes.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteOutputStyles.Plugin` after `KeteGitCommands.Plugin` in `pre` | internal plugin registration list |

**Sync checklist:** if upstream adds output styles or another persona setting, compare and drop one.

## Plan approval (feature/plan-approval)

`core/src/kete/plan-approval.ts` adds the `present_plan` tool: in Plan mode the agent presents its plan,
the user approves it in a form, and the session switches to Accept-edits or Default (and from upstream's
`plan` agent to the default agent). Upstream's Plan plugin (`plugin/plan.ts`) is unchanged; its reminder
still says the user switches agents, so Plan mode requests also get a short Kete reminder to call the tool.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KetePlanApproval.Plugin` after `KeteOutputStyles.Plugin` in `pre` | internal plugin registration list |

**Sync checklist:** if upstream adds its own plan-exit tool or changes the Plan reminder, compare and drop
ours or the extra reminder.

## Session mode (WS1 1.2)

`core/src/kete/session-mode.ts` owns the session metadata key `kete.sessionMode` (`code` | `work`): it is
validated and fixed at create, a child stays in its parent's mode, and a Work session stores its profile's
agent as the session's `agent` at create (a child that names no agent gets its mode's agent, not the parent's current one). Session hooks can't fail, so the refusals are plain guard calls, like
`KeteAddDir.guard` and `KeteUnattendedPolicy.guardMetadata` beside them. Storing the agent at create means
every `Agent.select(session.agent)` caller agrees without editing `agent.ts` or those callers.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/session.ts` | Import; `moded` guard line in `create`; `agent:` falls back to the mode's agent; `metadata:` uses `moded` | session hooks can't refuse a create |
| `core/src/session/session.ts` | Import; `KeteSessionMode.guardMetadata` in `setMetadata` | session hooks can't refuse an update |
| `core/src/session/transfer.ts` | Import; `metadata` runs through `KeteSessionMode.guardCreate` before `Created` (an import would otherwise bypass the create check) | import publishes `Created` itself |

**Sync checklist:** if upstream adds a session mode or typed session kind, compare and drop ours.

## Work enforcement (WS1 1.3)

`core/src/kete/work-mode.ts` (plugin `kete.work-mode`) holds a Work session (root-most session's
`kete.sessionMode`) to the Work profile through the `evaluate`, `tool.execute.before` and `session`
`context`/`compaction`/`generate` hooks; Code sessions pass through. The sandbox and audit changes are in
Kete-owned files (`kete/sandbox.ts`, `kete/sandbox/actions.ts`, `kete/audit.ts`).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteWorkMode.Plugin` in `pre` after `KetePermissionMode.Plugin` (after both loosening hooks; it only denies); its id in `guarded` | internal plugins are registered only in this list |

**Sync checklist:** none beyond the list entry; the plugin uses only public hooks.

## Verified open for file tools (fix/file-tools-verify-open, fix/file-tools-openat)

The read, write, edit and patch tools check a path (`FileAccess.resolve`) and later open it by the same path,
so a symlink swapped in between could redirect the open outside the approved folder. `core/src/kete/verified-open.ts`
records the real path each tool call checked (a per-call `Context.Reference` registry), and the local driver
opens the file and proves the descriptor is the file at that path (`realpath` and dev/ino, bigint, no POSIX-only
flags); on any mismatch nothing is read or written and the tool fails with "The file changed while it was being
opened; try again." Paths never checked in the call (glob, grep, other drivers, job mode) are untouched.

fix/file-tools-openat: on Linux and macOS the checked real path is opened relative to a descriptor of `/` with no
symbolic link in any component (`KeteConfinedFs.ops` over `openat2`, a per-component walk on kernels without it, or
`openat` with `O_NOFOLLOW_ANY` on macOS via `util/src/kete/darwin-ffi.ts`), so a folder swapped for a link after the
check redirects nothing: creates (with missing parents), overwrites, reads, deletes (`unlinkat`, files only), listings
and the formatter's pre-check are all covered. If the platform layer can't load, the file tools refuse with a clear
message (fail closed). Windows keeps the identity check only. Tests inject the platform through
`KeteVerifiedOpen.CurrentPlatform`.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/file-access.ts` | Import; one line recording `absolute -> real ?? absolute` after `KeteRealPath.follow` | the real path is computed only here |
| `core/src/environment/local.ts` | Import; marked blocks in `read`, `write`, `list` and `remove` delegating registered paths | `Files` takes a bare path, so a hook would reopen by path (the bug) |
| `core/src/formatter.ts` | Import; one line at the top of `Formatter.file` returning `false` unless `KeteVerifiedOpen.formattable(filepath)` | the formatter runs by path and has no hook before it |
| `core/src/tool/plugin/read.ts`, `write.ts`, `edit.ts`, `patch.ts` | Import; `KeteVerifiedOpen.scoped` as the last pipe of `execute` | each call needs its own registry and the clear error |
| `core/src/tool/plugin/patch.ts` (`patchFile`), `core/test/tool-patch.test.ts` | The permission request's `files` keep the shared indentation that `trimDiff` removes; the result's don't | the editors apply the patch to the file to show the edit before it is made |

**Sync checklist:** if upstream changes `Files.read/write/list/remove` in `local.ts` or adds another byte path for
the file tools (any new `Files` method the tools call, or another process that touches a checked path), route it
through `KeteVerifiedOpen`. The tools never call `files.move` or `files.mkdir` (patch "move" is `write` + `remove`).

## Code | Work switch (WS1 1.4)

`core/src/kete/work-agent.ts` (plugin `kete.work-agent`) registers the hidden `work-orchestrator` agent that
`modes/work.jsonc` names; it is its own plugin because `KeteRoles` skips organization users. The switch itself
is Kete-owned (`app/src/kete/mode-switch/`, mounted through the Kete sidebar's `mode` slot). The new-session
composer reads the chosen mode when it creates the session.

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteWorkAgent.Plugin` in `pre` right after `KeteRoles.Plugin` (before `KeteBudgetRule`) | internal plugins are registered only in this list |
| `app/src/new-session/composer-adapter.ts` | Import; `KeteModeSwitch.createFields(...)` before `data.session.create`; its `agent`/`metadata` replace two fields | the create call is built here; no hook between the composer and `session.create` |
| `app/src/runtime/i18n/en.ts` | Two keys (`kete.mode.label`, `kete.mode.unavailable`) | the dictionary is one file |

**Sync checklist:** if upstream changes `session.create`'s arguments in `composer-adapter.ts`, re-apply the three
marked lines; if upstream adds its own mode or workspace switch, compare and drop ours.

## Variant keys and key debugging (feature/variant-keys)

`tui/src/kete/variant-step.tsx` adds `variant.next` / `variant.previous` (Alt+. / Alt+,: the model
variant one step up or down, stopping at the ends); `tui/src/kete/keymap-debug.tsx` adds
`/keymap debug` (a toast per key with the parsed key, raw bytes and the command it ran, from the
keymap's `dispatch` event and `key:after` intercept through `useKeymap()`; no keymap edit).

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/config/keybind.ts` | Two marked defaults, `variant.next` and `variant.previous` | keybind defaults and their config schema are one upstream table |
| `tui/src/app.tsx` | Imports; `useKeteVariantStep()` and `useKeteKeymapDebug()` beside the other Kete hooks | app-level hooks have no registration seam |

**Sync checklist:** if upstream adds its own variant up/down commands or a key debugging view, compare
and drop ours.

## Transcript search and the copy picker (feature/transcript-search)

`tui/src/kete/transcript-search.tsx` adds `session.search` (`<leader>/`, `/find`): a bar above the prompt that
finds text in the session's rendered text nodes and highlights the current match with the renderer's
selection. `tui/src/kete/copy-picker.tsx` adds the copy picker (response, one code block, transcript).

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/routes/session/index.tsx` | Imports; the search controller after `ensureAllRows`; the bar after the `session.composer.top` slot; the prompt `disabled` while the bar is open (so it can't take the focus back); `messages.copy` opens the picker instead of copying (its last five lines) | the search needs the route's scroll box and `ensureAllRows` (tail-first mounting); the slot gets neither |
| `tui/src/routes/session/dialog-message.tsx` | Copy on a reply with code blocks opens the picker | the dialog's options are a literal list |
| `tui/src/config/keybind.ts` | `session.search` default | keybind defaults are one upstream table |

**Sync checklist:** if upstream adds transcript search or per-block copy, compare and drop ours; if
`messages.copy`'s run changes, re-apply the picker at its end.

## Vim mode (feature/vim-mode)

`tui/src/kete/vim.ts` is the engine (normal and insert modes, motions, operators, text objects, undo, search);
`tui/src/kete/vim-prompt.tsx` feeds it the prompt's keys through a keymap intercept and applies each result as
one textarea edit, and adds `/vim`. No upstream vim mode existed (checked 2026-11-05).

| File | Change | Why no seam |
| --- | --- | --- |
| `tui/src/component/prompt/index.tsx` | Import; `useKeteVim(inputTarget)`; `keteVim.reset()` in `clearPrompt`; `cursorStyle` through `keteVim.cursorStyle`; `vim` label on both `KeteStatusLineRow`s | the controller needs the prompt's textarea and its clear path |
| `tui/src/config/index.tsx` | `vim` key | the TUI config schema is upstream's |
| `tui/src/plugin/builtins.ts` | Import; `KeteVim` in the list | builtin plugin list |

**Sync checklist:** if upstream adds a vim mode or its own modal editing, compare and drop ours; if the prompt's
textarea stops using display-column offsets, `columnOf`/`indexOf` in `vim-prompt.tsx` must follow.

## Billing (feature/billing-cli)

`kete usage`, `kete billing`, the balance and its notices, and the out-of-credit question
(`docs/platform/billing-v1.md`). Kete files: `util/src/kete/billing.ts`, `schema/src/kete/billing.ts`,
`core/src/kete/billing.ts`, `cli/src/kete/billing*.ts`, `tui/src/kete/balance.tsx` and the editors' billing files.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/index.ts` | Handler map entries for `usage`, `billing` and `org` | the handler map is a literal |
| `core/src/plugin/internal.ts` | Import; `KeteBillingPlugin` in `post`, after `KeteAgentSync` | internal plugin list |
| `cli/src/run/noninteractive.ts` (and its test) | Import; a `kete.billing` warning event prints one line to stderr | the event loop has no hook |

**Sync checklist:** check that upstream hasn't added a top-level `usage`, `billing` or `org` command, and that the
`retry` hook still runs for errors that aren't retryable (the question depends on it; `core/test/kete/billing.test.ts`
covers the hook, not the runner).

## Stream-JSON run output (feature/run-stream-json)

`kete run --format stream-json` (`docs/run-output.md`): the `json` lines plus text deltas and a final `result`.
The totals and the `result` line are Kete-owned (`cli/src/kete/run-stream.ts`); `--format json` is unchanged.

| File | Change | Why no seam |
| --- | --- | --- |
| `cli/src/commands/commands.ts` | `stream-json` in `run`'s `format` choices and its description | flags are literals |
| `cli/src/commands/handlers/run.ts` | Import; maps `stream-json` to `json` plus a stream; `finish()` at the end and when no server is found, `interrupt()` on Ctrl+C | the handler owns the exit |
| `cli/src/run/run.ts` | `stream` in the input, passed on; `reportRunError` records its error | errors before the run loop print there |
| `cli/src/run/noninteractive.ts` | `stream` in the input; `emit` records each line; text and reasoning deltas are printed | the loop drops deltas and its output is inline |

**Sync checklist:** if upstream adds its own streaming format or result line, compare and drop ours.

## `/loop` (feature/loop-command)

`core/src/kete/loop.ts` adds `/loop [interval] <task>` and `/loop stop` on upstream's automations
(`core/src/automation.ts`; the schedule engine before v2.5.1).

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/plugin/internal.ts` | Import; `KeteLoop.Plugin` in the list | internal plugin list |

The `ends_at` patch to `schedule.ts` was dropped in the v2.5.1 sync with the file.

**Sync checklist:** if upstream adds its own `/loop`, compare and drop ours; if Kete turns `automations` on by
default, drop the hint about the setting.

## Upstream v2.5.1 sync (upstream/v2.5.1)

Not v2.6: v2.6.0 replaces the Electron desktop and web app with Rust, and Kete's desktop app and Work mode are built on
them. Moving past v2.5.x is its own decision.

Patches that changed shape in the v2.2.5 → v2.5.1 sync, beyond the rows updated above.

| File | Change | Why |
| --- | --- | --- |
| `schema/src/config.ts` (`automations`), `core/src/config/normalize.ts` | Automations are off unless configured; the old `experimental.automations`/`schedules` still turn them on | upstream turned unattended runs on by default |
| `core/src/automation.ts`, `core/src/automation/shell.ts` | An automation's command goes through `core/src/kete/shell-guard.ts` (credentials stripped, OS sandbox; nobody to ask, so what needs approval is refused) | upstream starts it directly, around the shell tool's guards |
| `core/src/tool/plugin/shell.ts` | The same guard; a command on another machine is passed as not local, so it counts as unsandboxed; a job never leaves commands with the daemon | v2.5 runs commands on paired machines and hands running ones to a daemon |
| `core/src/shell.ts` | No shell daemon in job mode | a job's commands run only through its isolated runner |
| `core/src/shell.ts` | On Linux the daemon starts a sandboxed command through a small shell (`KeteSandboxPlans.forDaemon`) | the daemon starts commands on a thread that then ends, and `--die-with-parent` kills the sandbox with that thread |
| `core/src/environments.ts` | In job mode the server's own environment is bare | tools can now pick an environment by id, which would go around the confined one |
| `core/src/config/plugin/instruction.ts` | In a job the walk for instruction files stops at the project root, and files outside the working tree are read from the host | upstream reads them through the environment, which refuses paths outside the tree, so jobs failed |
| `core/src/plugin/provider/claude-agent/index.ts` | Does nothing in job mode | its SDK starts `claude` outside Kete's spawn seam |
| `ai/src/route/executor-service.ts` | An `AIError` from the client is passed on as it is | the job request filter now wraps `AIHttpClient`; its refusals are not transport failures |
| `core/src/instruction-discovery.ts`, `core/src/session/instructions.ts` | Upstream's `CLAUDE.md` reading defaults off; `load` loads the files `kete/memory-files.ts` picked | Kete reads them itself, with its setting and import rules |
| `core/src/tool/plugin/{edit,patch,read}.ts` | `KeteVerifiedOpen` on upstream's machine-aware file access | both kept |
| `core/src/kete/subagents.ts`, `core/src/kete/worktrees.ts` | Follow upstream's subagents, which always run in the background and report when they settle; `kete.subagents.worktree: "background"` covers every editing subagent except a workflow's steps | upstream removed the foreground mode |
| `server/src/handlers/rpc.ts` | Kete's RPCs wait for plugin activation | upstream stopped waiting; a client asks for the handshake first |
| `cli/src/index.ts`, `cli/src/commands/commands.ts` | Upstream's hidden `login` alias is not kept | `kete login` signs in to the Kete account |
| `app/src/runtime/server/health{,-machine}.ts` | An `incompatible` state | the protocol handshake, on upstream's new state machine |
| `app/src/shell/shell.tsx` | Upstream's tips are off | they advertise OpenCode's other products and look up which apps are installed |
| `gui-plugins/src/updater/main.ts`, `desktop/electron-builder.config.ts` | No update feed | Kete has none yet |
| `util/src/kete/folder-trust.ts`, `core/src/kete/folder-trust.ts` | `identities` and the `experimental` settings that reach past the project wait for trust | an identity can run a command; flags can now be set from a project's config |
| `core/src/plugin/host.ts`, `core/src/push/watcher.ts`, `core/src/codemode/tool.ts`, `core/src/mcp/{client,index}.ts`, `core/src/oauth/page.ts`, `core/src/machine/driver.ts`, `core/src/plugin/provider/litellm.ts`, `core/src/tool/plugin/env-secret.ts`, `cli/src/commands/handlers/machine/common.ts`, `server/src/{routes,handlers/persistent-pty}.ts` | New upstream strings through `Brand` | the leak check |
| `.github/workflows/{check-cli-rs,check-docs,deploy-site,release-cli-rs,triage-close-linked,triage-slop}.yml`, `release.yml`'s schedule | Manual only; the original `on:` kept as a comment. Disable the new files after merging | new upstream workflows start enabled once on `main` |

Upstream's `edit`, `write` and `patch` results are plain text now and `shell`'s output has `exitCode`, so Kete reads the
files a call names from its input (`core/src/kete/touched-files.ts`: audit log, stale-write guard, language servers) and a
command's exit code from the result's metadata. `core/test/kete/tool-results.test.ts` checks this against the real tools.

`script/lint-changed.ts` (the pre-push hook) compares with `main`; upstream's compares with its `dev`, which would count
every Kete file as changed.

Kept as upstream has it, to know about:

- Plugins named by a range, `@latest` or a Git branch update themselves once a day (upstream #64764, #65052). Folder trust
  covers the name, not each new version.
- Code Mode's `Bun.file`/`Bun.write` and the machine and video tools don't go through `KeteVerifiedOpen`; they have
  upstream's permission checks only.
- `mcp/oauth.ts` still identifies the client with OpenCode's metadata URL (as before the sync).

`core/test/boot-work.test.ts` wrote `opencode.json`, which Kete doesn't read, so it had never counted anything; now it does,
and it showed `kete/local-models.ts` copying every model on each rebuild (it reads the one in use now).

**Sync checklist:** a new way to start a program or read a file (environment, daemon, automation, plugin SDK) needs a row in
`core/test/kete/job-{fs,spawn}-sites.test.ts` and, for commands, `kete/shell-guard.ts`; compare new `experimental` flags with
`EXPERIMENTAL_GUARDED` in `util/src/kete/folder-trust.ts`.

## Managed settings (E3, 2026-12-27)

| File | What | Why |
| --- | --- | --- |
| `core/src/config/discovery.ts` | The system directory and the macOS preference domain are Kete's (`util/src/kete/managed-settings.ts`) | no fallback to OpenCode's locations |
| `core/src/config.ts` | `load` calls `KeteManagedSettings.verify`; `loadPreferences` records the profile's text for it | upstream logs and skips an administrator's file it can't use, which lifts the restrictions |

`core/test/config/config.test.ts` expects the new paths.

## Untrusted TLS certificates (feature/proxy-ca)

| File | Change | Why no seam |
| --- | --- | --- |
| `core/src/model-retry.ts` | `policy` doesn't retry what `KeteTls.untrusted` recognises | the retry decision has no hook |
| `core/src/session/to-session-error.ts` | The same failures get a message naming `NODE_EXTRA_CA_CERTS` | error text is built here |

Tests: `core/test/kete/tls.test.ts`, `cli/test/kete/proxy.test.ts` (a real `kete run` behind a proxy).
