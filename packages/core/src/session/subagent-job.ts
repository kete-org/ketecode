export * as SubagentJob from "./subagent-job.js"

import { Context, Effect, Layer } from "effect"
import { Node } from "@opencode/util/effect/app-node"
import type { LayerNode } from "@opencode/util/effect/layer-node"
import { Job } from "../job.js"
import { SessionExecution } from "./execution.js"

type Recovery = Extract<Job.Recovery, { kind: "subagent" }>

// kete_change start: callers in a location wrap the run (KeteSubagents.bound: timeout, worktree note); this
// service is global and has no config of its own
export type Bound = <E>(childID: Recovery["childSessionID"], run: Effect.Effect<string, E>) => Effect.Effect<string, E | Error>
// kete_change end

export interface Interface {
  readonly start: (recovery: Recovery, bound?: Bound) => Effect.Effect<Job.Info> // kete_change
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SubagentJob") {}

export function start(
  jobs: Job.Interface,
  execution: SessionExecution.Interface,
  recovery: Recovery,
  options?: {
    readonly notificationID?: Job.Background["notificationID"]
    /** Restart recovery continues the child's interrupted turn. */
    readonly continued?: boolean
    readonly bound?: Bound // kete_change
  },
) {
  const id = recovery.childSessionID
  return jobs.start({
    id,
    type: "subagent",
    title: recovery.description,
    metadata: options?.notificationID === undefined ? {} : undefined,
    recovery,
    notificationID: options?.notificationID,
    background: true,
    run: execution.resume(id, { continued: options?.continued }).pipe(
      // Only an explicit caller cancel releases the child's claim. A server shutdown
      // interrupts this job but must leave the child resumable on the next start.
      Effect.onInterrupt(() =>
        jobs.isCancelled(id).pipe(Effect.flatMap((cancelled) => (cancelled ? execution.interrupt(id) : Effect.void))),
      ),
      Effect.as(""),
      (run) => (options?.bound ? options.bound(id, run) : run), // kete_change: KeteSubagents timeout
    ),
  })
}

const make = Effect.gen(function* () {
  const execution = yield* SessionExecution.Service
  const jobs = yield* Job.Service
  // Jobs outlive the plugin that launched them. Fork with the global context too, rather
  // than retaining the caller's location.
  const context = yield* Effect.context<never>()

  return Service.of({
    start: (recovery, bound) => start(jobs, execution, recovery, { bound }).pipe(Effect.setContext(context)), // kete_change: bound
  })
})

export const layer = Layer.effect(Service, make)

export const node: LayerNode.Provider<Service, never, typeof Node.tags.values.global> = Node.makeGlobalNode({
  service: Service,
  layer,
  deps: [SessionExecution.node, Job.node],
})
