// What a subagent's report to its parent says beyond the answer. Upstream writes the report when the child's
// execution settles (session/execution/subagent-report.ts), in the global session layer; the timeout, the worktree
// note and the workflow tool live in a location's plugins. This is the seam between them, keyed by the child's ID:
// - `during` registers a child's worktree note for as long as its job runs (KeteSubagents.bound).
// - `stop` says why Kete is stopping a child, so its report is an error with that reason and not "cancelled".
// - `Collector` hands the report to the caller that started the child (a workflow step) and sends no notice.

export * as KeteSubagentOutcome from "./subagent-outcome.js"

import { Context, Deferred, Effect } from "effect"
import type { SessionSchema } from "../session/schema.js"

export interface Report {
  readonly status: "completed" | "error" | "cancelled"
  readonly body: string
}

/** Provided around a subagent tool call whose caller waits for the answer itself. */
export const Collector = Context.Reference<Deferred.Deferred<Report> | undefined>("@kete/SubagentOutcome/Collector", {
  defaultValue: () => undefined,
})

interface Entry {
  readonly note?: (finished: boolean) => Effect.Effect<string | undefined>
  readonly collector?: Deferred.Deferred<Report>
  stopped?: string
}

// Session IDs are unique per process, so concurrent agents never share an entry.
const entries = new Map<SessionSchema.ID, Entry>()

/** Runs a child's job with its `note` (and the calling workflow's collector) registered. */
export const during = <A, E, R>(
  childID: SessionSchema.ID,
  options: { readonly note: NonNullable<Entry["note"]>; readonly collector?: Deferred.Deferred<Report> },
  run: Effect.Effect<A, E, R>,
) =>
  Effect.suspend(() => {
    const entry: Entry = { note: options.note, collector: options.collector }
    entries.set(childID, entry)
    return run.pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (entries.get(childID) === entry) entries.delete(childID)
        }),
      ),
    )
  })

/** Record why Kete stops `childID`, just before interrupting it. */
export const stop = (childID: SessionSchema.ID, reason: string) =>
  Effect.sync(() => {
    const entry = entries.get(childID)
    if (entry) entry.stopped = reason
    else entries.set(childID, { stopped: reason })
  })

/**
 * Called once as the child settles, outside the settlement transaction (a note runs git). `amend` completes the
 * report; `collect`, when set, takes it instead of a notice to the parent.
 */
export const settle = Effect.fnUntraced(function* (childID: SessionSchema.ID, succeeded: boolean) {
  const entry = entries.get(childID)
  entries.delete(childID)
  const extra = entry?.note ? yield* entry.note(succeeded) : undefined
  const collector = entry?.collector
  return {
    amend: (report: Report): Report => {
      const base: Report =
        entry?.stopped !== undefined && report.status === "cancelled"
          ? { status: "error", body: entry.stopped }
          : report
      return extra === undefined ? base : { ...base, body: `${base.body}\n\n${extra}` }
    },
    collect: collector ? (report: Report) => Deferred.succeed(collector, report).pipe(Effect.asVoid) : undefined,
  }
})
