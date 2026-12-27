# Settings an administrator controls

On machines you manage, put a `kete.json` (or `kete.jsonc`) where only administrators can write. Users, projects and
environment variables can't override it, and it works offline and without a Kete account.

| System | File |
| --- | --- |
| Linux | `/etc/kete/kete.json` |
| macOS | `/Library/Application Support/kete/kete.json`, or a device management profile for `ai.ketecode.managed` with the same settings as keys |
| Windows | `C:\ProgramData\kete\kete.json` (on the drive Windows runs from) |

Kete Code doesn't check who owns the file. Create the folder as an administrator and give users read access only; on
Windows, ordinary users can create folders in `ProgramData`, so create it even if you don't need it yet.

```json
{
  "policies": [
    { "action": "tool.use", "resource": "shell:git push*", "effect": "deny" },
    { "action": "provider.use", "resource": "*", "effect": "deny" },
    { "action": "provider.use", "resource": "kete", "effect": "allow" },
    { "action": "mcp.use", "resource": "*", "effect": "deny" }
  ],
  "share": "disabled",
  "update": "disable",
  "kete": { "sandbox": { "mode": "required" } }
}
```

- **Use `policies` for rules.** For each action the last matching rule decides. Actions: `tool.use` (with
  `<permission>:<pattern>`), `provider.use`, `mcp.use`, `skill.use`, `plugin.use`, `websearch.use`, `integration.use`.
  Don't use `permissions` for this: a user's agent rules come after it.
- **Other settings** replace the user's. `kete` is one setting: yours replaces the user's whole `kete` section, except
  `kete.sandbox`, where the strictest value of each option wins.
- **With an organization policy** from the Kete platform, both apply: whatever either one denies is denied.
- **Avoid `{env:…}` and `{file:~/…}`** in this file: users control what they contain.

A shell rule matches the command text, so it stops accidents, not someone determined to get around it. The sandbox is
the stronger limit (`docs/sandbox.md`).

## If the file can't be used

Kete Code doesn't start when the file can't be read, isn't valid JSON, or has a setting with a wrong value, and says
which file. A running server keeps the settings it has. `kete upgrade`, `--version` and `--help` still work. Settings a
version doesn't know are ignored, so one file can serve several versions.

`kete doctor` lists the file as "administrator's settings". Try a change on one machine first.
