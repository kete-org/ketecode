# `kete run` output for scripts

`kete run --format <format>` chooses what a non-interactive run prints on stdout.

| Format | Use it for |
|---|---|
| `default` | People: the answer as text |
| `json` | Scripts that need each finished step: one JSON object per line |
| `stream-json` | CI and apps that show progress or need the outcome: the `json` lines, plus live text and a final `result` line |

```sh
kete run --format stream-json "Fix the failing test" | jq -r 'select(.type == "result") | .status'
```

Every line has `type`, `timestamp` (milliseconds) and `sessionID`. Ignore types and fields you don't know: new
ones can be added.

| `type` | When | Main fields |
|---|---|---|
| `step_start`, `step_finish` | a model call starts and ends | `part`; `step_finish` has `part.cost` and `part.tokens` |
| `text` | a finished piece of the answer | `part.text` |
| `reasoning` | finished thinking, with `--thinking` | `part.text` |
| `tool_use` | a tool call finished or failed | `part.tool`, `part.state` |
| `error` | the run hit an error | `error.message` |
| `background_wait` | the answer is done and the run waits for background jobs it started (subagents, commands) | `jobs`: `id`, `kind`, `title` |
| `text_delta`, `reasoning_delta` | `stream-json` only: text as it is written | `delta`; ends with the next `text` (or `reasoning`) line that has the same `part.messageID` |
| `result` | `stream-json` only: the last line | below |

Deltas are for display. The `text` line always holds the whole text, so don't add the two together.

`result` fields:

- `status`: `success`, `error` or `interrupted`, always in line with `exitCode` (the process's exit code).
- `text`: the last message's text. `error`: the first error, if any.
- `steps`, `cost` (US dollars), `tokens`, `durationMs`: totals for this run only. Subagents run in their own
  sessions and aren't counted.

There is no `result` line when the command line itself is wrong (the message goes to stderr) or when the
process is killed, including by a second Ctrl+C. Treat a missing `result` as a failure.

## From code

The [TypeScript](../packages/kete-sdk/README.md) and [Python](../packages/kete-sdk-python/README.md) SDKs start the
run, read these lines and stop it for you.
