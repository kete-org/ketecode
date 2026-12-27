# Settings an administrator controls

On machines you manage, put a `kete.json` (or `kete.jsonc`) where only administrators can write. Users, projects and
environment variables can't override it, and it works offline and without a Kete account.

| System | File |
| --- | --- |
| Linux | `/etc/kete/kete.json` |
| macOS | `/Library/Application Support/kete/kete.json`, or a device management profile for `ai.ketecode.managed` with the same settings as keys |
| Windows | `C:\Program Files\kete\kete.json` (on the drive Windows runs from) |

Kete Code doesn't check who owns the file: give users read access only. Restart running services after you change it
(`kete service restart`).

```json
{
  "policies": [
    { "action": "tool.use", "resource": "shell:git push*", "effect": "deny" },
    { "action": "tool.use", "resource": "sandbox_off:*", "effect": "deny" },
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "kete", "effect": "allow" },
    { "action": "mcp.use", "resource": "*", "effect": "deny" }
  ],
  "share": "disabled",
  "update": "disable",
  "kete": { "sandbox": { "mode": "required", "network": "approved" } }
}
```

- **Use `policies` for rules.** For each action the last matching rule decides. Actions: `tool.use` (with
  `<permission>:<pattern>`), `provider.use`, `mcp.use`, `skill.use`, `plugin.use`, `websearch.use`, `integration.use`.
  Don't use `permissions` for this: a user's agent rules come after it.
- **Other settings** replace the user's. `kete` is one setting: yours replaces the user's whole `kete` section, with two
  exceptions. Hooks add up; deny `hooks:*` with `tool.use` to turn them all off. For `kete.sandbox`, the stricter value
  wins for each option you set, and only your `allowWrite` and `allowRead` count.
- **`"mode": "required"`** refuses commands when no sandbox is available. Users can still approve running one command
  outside it, unless you deny `sandbox_off:*` as above.
- **With an organization policy** from the Kete platform, both apply: whatever either one denies is denied.
- **A provider rule** matches the provider's name, not its address: users can still point an allowed one elsewhere.

A shell rule matches the command text, so it stops accidents, not someone determined to get around it. The sandbox is
the stronger limit (`docs/sandbox.md`).

## If the file can't be used

Kete Code doesn't start, and says which file and why, when it can't be read, isn't valid JSON, has a setting with a wrong
value or an old setting it can't apply, or contains `{env:…}` or `{file:…}` (users control what those hold). A folder
already open in a running server keeps the settings it has. `kete upgrade`, `--version` and `--help` still work.

- **A misspelt setting is ignored,** like one from a newer version. Check on one machine that a rule does what you want.
- **A policy action an older version doesn't know stops it.** Update Kete Code before you use a new one.
- **With a macOS profile,** background update checks still follow the user's own `update` setting; use the file as well to
  turn them off. If a profile exists for the user and for the machine, only the user's is read.

`kete doctor` lists the file as "administrator's settings".
