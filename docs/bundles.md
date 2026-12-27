# Plugin bundles

A bundle is a set of skills, agents, commands, hooks and MCP servers that belong together. `kete bundle` installs one
from a marketplace (a git repository or a folder that lists bundles), updates it and removes it as a unit. Bundles
made for Claude Code work as they are.

```sh
kete bundle marketplace add Kete-org/kete-loom     # installs nothing yet
kete bundle install kete-loom@kete-loom
kete bundle list
kete bundle update                                 # all of them, or name one
kete bundle remove kete-loom
```

`/bundle` in the terminal UI does the same for you (not for a project), with the same approval.

Bundles are not `kete plugin`: that manages code plugins (npm or git packages that run inside Kete Code).

## Before you install

A bundle can run code on your computer: its hooks run on their own at points of a session, and its MCP servers start
with one. So `install` and `update` first show everything the bundle adds, with every hook command, every MCP server,
every shell command its commands run and every permission its agents are given in full. Nothing is written until you
say yes. Read those lines; for a bundle installed for you (not a project) there is no later question.

- `--yes` skips the question. Your organization's policy can still require it, or refuse (`bundle.install`, with the
  repository as the resource, as `skill.install`).
- Hooks run in the [OS sandbox](sandbox.md) unless the bundle declares otherwise, which the list marks
  `OUTSIDE THE SANDBOX`.
- A bundle can't read your files or variables through `{file:…}`. An MCP server may name environment variables it
  needs (`{env:NAME}`), shown in the list.
- Fetching runs nothing: no git hooks, and symlinks, hard links, paths outside the bundle, more than 5,000 files or
  50 MiB are refused.

## Where things go

| | For you (default) | `--project` |
| --- | --- | --- |
| Skills | `~/.config/kete/skills/<name>/` | `.kete/skills/<name>/` |
| Agents, commands | `agents/<bundle>/`, `commands/<bundle>/` there: `/kete-loom/commit` | the same under `.kete/` |
| Hooks, MCP servers | your `kete.json` | the project's `kete.json` |
| Files they run | `bundles/<bundle>/` there | `.kete/bundles/<bundle>/` |
| What was installed | `bundles.lock.json` there | `.kete/bundles.lock.json` |

A project's hooks and MCP servers wait until each person [trusts the folder](folder-trust.md). Their commands name the
scripts relative to the project, so start Kete Code in the project's folder: elsewhere they aren't found, and a
`PreToolUse` hook that can't run blocks the call.

If a skill or MCP server of that name is already there, nothing is installed and the names are listed;
`--skip-existing` keeps yours and installs the rest. `update` and `remove` leave alone what you changed since, and say
so. If an install is interrupted, `kete bundle remove <name>` cleans up.

## Bundles made for Claude Code

The `.claude-plugin/` format is translated. What Kete Code has no equivalent for is listed under "Left out".

- **Hooks** keep getting Claude Code's input ([`format: "claude"`](hooks.md#hooks-written-for-claude-code)). A hook on
  `Edit` or `Write` also gets patches. Events Kete Code doesn't have, and `prompt` or `agent` hooks, are left out.
- **Agents** limited to some tools keep the limit for editing, shell, web and subagents. MCP tools aren't covered by it.
  Their model isn't taken over.
- **Commands** keep their text; Claude Code's own settings (`allowed-tools`, `model`) are dropped, so Kete Code's
  permissions decide.
- **MCP servers**: `${NAME}` becomes `{env:NAME}`. A server that uses a default (`${NAME:-value}`) is left out.
- Output styles, language servers and settings a bundle asks for (`userConfig`) are left out.

## Making a bundle for Kete Code

Use the same layout with `.kete-plugin/` instead of `.claude-plugin/`; a bundle can have both, with the same name and
version, and Kete Code reads its own. `hooks` then takes [`kete.hooks`](hooks.md) entries and `mcp` takes `mcp.servers`
entries as they are (or the path of a JSON file with them). `${KETE_PLUGIN_ROOT}` is the installed folder.

```json
{
  "name": "acme",
  "version": "1.0.0",
  "agents": ["./agents/planner.md"],
  "hooks": { "PreToolUse": [{ "match": "shell", "command": "node \"${KETE_PLUGIN_ROOT}/check.js\"" }] },
  "mcp": { "docs": { "type": "remote", "url": "https://docs.example.com/mcp" } }
}
```

`.kete-plugin/marketplace.json` lists the bundles: `{ "name": "acme", "plugins": [{ "name": "acme", "source": "./" }] }`.
`source` is a folder of the repository, or another one: `{ "source": "github", "repo": "owner/name", "ref": "v1" }` or
`{ "source": "url", "url": "https://…" }`. Raise `version` for each release: `update` skips a version it already has.
