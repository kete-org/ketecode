# Kete Code SDK for TypeScript and JavaScript

Run [Kete Code](https://github.com/kete-org/ketecode), the AI coding agent, from your own code. Needs Node 18 or Bun.

```sh
npm install @ketecode/sdk
```

This brings the `kete` binary along. Set up a model once with `npx kete auth login`, or pass a provider's API key in
the environment.

```ts
import { run } from "@ketecode/sdk"

const review = run("Fix the failing test", {
  cwd: "/path/to/project",
  permissionMode: "accept-edits",
  signal: AbortSignal.timeout(10 * 60_000),
})

for await (const event of review) {
  if (event.type === "text_delta") process.stdout.write(event.delta)
}

const { status, text, cost } = await review.result()
```

- **Events** are the lines of `kete run --format stream-json`
  ([reference](https://github.com/kete-org/ketecode/blob/main/docs/run-output.md)). Skip the loop if you only need
  `result()`. Ignore types you don't know.
- **A failed run doesn't throw:** check `status` (`success`, `error` or `interrupted`). `KeteError` means there was no
  result at all, such as a wrong option.
- **Permissions:** nobody can answer a question during a run, so an action that would ask is refused. Choose what runs
  without asking with `permissionMode`.
- **Stopping:** leaving the loop or aborting `signal` interrupts the run. On Windows it is ended at once, without a
  result.
- **A project's own plugins, hooks and MCP servers** load only if you trusted the folder, or with
  `trustProjectConfig: true`. Don't set that for code you don't know.
- **Another binary:** `executable: "/path/to/kete"`.
