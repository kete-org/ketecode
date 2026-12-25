// `/loop [interval] <task>` (docs/loop.md): runs a task now and repeats it in this session on upstream's schedule
// engine (schedule.ts), which skips a run while the last one still waits and lets one process fire. `/loop stop`
// ends this session's loops. No model call is needed to set one up, unlike `/schedule`. Needs `experimental.schedules`,
// like the engine; the command is always listed so that it can say so.
// shortcut: a repeated run sends the text only, not files attached to the first; upgrade when a schedule action takes files.

export * as KeteLoop from "./loop.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { Schedule } from "../schedule.js"

/** Marks a schedule as a loop, for `/loop stop`. */
const NAME = "/loop"
const MINUTE = 60_000
const UNITS = { s: ["second", 1_000], m: ["minute", MINUTE], h: ["hour", 60 * MINUTE], d: ["day", 24 * 60 * MINUTE] } as const
const DEFAULT = "10 minutes"
/** A forgotten loop must not spend money forever. */
const ENDS = "24 hours"
const INTERVAL =
  /^(?:every\s+)?(\d+)\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?)(?:\s+|$)/i
/** Text that starts like an interval but isn't one, such as "every hour", "1.5h" or "1h30m": not the default's 10 minutes. */
const UNREAD = /^(?:every\b|\d+(?:[.,]\d+)?\s*(?:s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|wks?|weeks?)(?![a-z]))/i

const fail = (message: string) => Effect.fail(new Error(message))

const parse = Effect.fnUntraced(function* (text: string) {
  const match = INTERVAL.exec(text)
  const task = text.slice(match?.[0].length ?? 0).trim()
  if (!task) return yield* fail("Say what to repeat, for example: /loop 10m check the build. /loop stop ends it.")
  // A repeated run is sent as plain text, so a command would run once and then reach the model as a word.
  if (/^\/[\w:-]+(\s|$)/.test(task)) return yield* fail("/loop can't repeat a command. Describe the task in words instead.")
  if (!match && UNREAD.test(text))
    return yield* fail("Couldn't read the interval. Write it as whole minutes or hours, for example: /loop 90m check the build.")
  if (!match) return { every: DEFAULT, task }
  const [unit, size] = UNITS[match[2]![0]!.toLowerCase() as keyof typeof UNITS]
  const count = Number(match[1])
  const millis = count * size
  if (millis < MINUTE) return yield* fail("The shortest interval for /loop is 1 minute.")
  if (millis >= 24 * 60 * MINUTE)
    return yield* fail("A loop ends after 24 hours, so its interval must be shorter. Use /schedule for longer ones.")
  return { every: `${count} ${unit}${count === 1 ? "" : "s"}`, task }
})

export const Plugin = define({
  id: "kete.loop",
  effect: Effect.fn(function* (ctx) {
    const schedules = yield* Schedule.Service
    yield* ctx.command.transform((editor) =>
      editor.add({
        name: "loop",
        description: "repeat a task in this session for a day [interval, default 10m] <task>, or stop",
        execute: Effect.fnUntraced(function* (input) {
          const text = input.prompt.text.trim()
          if (/^stop$/i.test(text)) {
            const loops = (yield* schedules.list({ sessionID: input.sessionID })).filter(
              (row) => row.name === NAME && row.status !== "done",
            )
            if (loops.length === 0) return yield* fail("No loop is running in this session.")
            yield* Effect.forEach(loops, (row) => schedules.remove(row.id), { discard: true })
            return
          }
          const { every, task } = yield* parse(text)
          const row = yield* schedules
            .create({
              sessionID: input.sessionID,
              name: NAME,
              when: { type: "every", every },
              ends: { after: ENDS },
              action: { type: "prompt", prompt: task },
            })
            .pipe(
              Effect.catchTag("Schedule.DisabledError", () =>
                fail('/loop needs scheduled tasks. Add "experimental": { "schedules": true } to your Kete config.'),
              ),
            )
          yield* ctx.session
            .prompt({
              ...input.prompt,
              sessionID: input.sessionID,
              text: `${task}\n\n(This runs again every ${every} for ${ENDS}. /loop stop ends it.)`,
              delivery: input.delivery,
            })
            .pipe(Effect.tapError(() => schedules.remove(row.id).pipe(Effect.ignore)))
        }),
      }),
    )
  }),
})
