export * as AutomationShell from "./shell.js"

import type { Automation } from "@opencode/schema/automation"
import { Effect } from "effect"
import { Agent } from "../agent.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { Permission } from "../permission.js"
import { Plugin } from "../plugin/service.js"
import type { SessionSchema } from "../session/schema.js"
import { Shell } from "../shell.js"
import { ShellPermissions } from "../shell/permissions.js"
import { ShellSelect } from "../shell/select.js"
import { type Invocation, matchesAuthor } from "./author.js"
import { KeteSandbox } from "../kete/sandbox.js" // kete_change
import { KeteShellGuard } from "../kete/shell-guard.js" // kete_change
import { KeteToolEnv } from "../kete/tool-env.js" // kete_change
import { Session } from "../session.js" // kete_change

export const authorize = Effect.fnUntraced(function* (
  owner: SessionSchema.Info,
  name: string,
  trigger: Automation.Trigger,
  action: Automation.ShellAction,
  invocation?: Invocation,
) {
  if (invocation) yield* Plugin.awaitActivation
  const agents = yield* Agent.Service
  const agent = yield* agents.select(owner.agent)
  if (invocation && !matchesAuthor(owner, agent.info, invocation))
    return yield* Effect.fail("Create the automation with the session's current agent")
  const select = yield* ShellSelect.Service
  const environment = yield* Environment.Service
  const access = yield* FileAccess.Service
  const permission = yield* Permission.Service
  const program = yield* select.resolve({ priority: "compat" })
  const target = yield* access
    .resolve({
      path: ".",
      base: { absolute: owner.location.directory, environment },
      kind: "directory",
    })
    .pipe(Effect.mapError((error) => error.message))
  const requests = yield* ShellPermissions.requests(access, {
    command: action.command,
    program,
    target,
    once: true,
    policy: Effect.succeed(Permission.Policy.fromRules(agent.info?.permissions ?? [], owner.permissions ?? [])),
  }).pipe(Effect.mapError((error) => error.message))
  // No save patterns: approval applies only to the command stored in this automation.
  yield* Effect.forEach(
    requests,
    (request) =>
      permission.assert({
        ...request,
        ...(invocation ?? { sessionID: owner.id, agent: agent.id }),
        metadata: { automation: name, trigger, unattended: true, command: action.command },
      }),
    { discard: true },
  )
})

// Approved once at creation (see authorize); runs intentionally don't recheck permissions. Pause or delete to stop future runs.
export const start = Effect.fnUntraced(function* (
  owner: SessionSchema.Info,
  action: Automation.ShellAction,
  directory: string,
) {
  yield* Plugin.awaitActivation
  const shell = yield* Shell.Service
  const select = yield* ShellSelect.Service
  const program = yield* select.resolve({ priority: "compat" })
  // kete_change start: like the shell tool's commands, without credentials and in the OS sandbox. Nobody is there to
  // ask, so running with network or outside the sandbox needs a rule that allows it.
  const guard = yield* KeteShellGuard.make(yield* Session.Service)
  const permission = yield* Permission.Service
  let sandboxed: KeteSandbox.Prepared | undefined
  const release = Effect.suspend(() => sandboxed?.release ?? Effect.void)
  // kete_change end
  const info = yield* shell.create(
    { command: action.command, cwd: directory, shell: program, metadata: { sessionID: owner.id } },
    (input) =>
      Effect.sync(() => {
        // Hooks can set the environment, but the stored command and its working directory are fixed.
        input.command = action.command
        input.cwd = directory
        input.shell = program
        input.timeout = 0
      }).pipe(
        // kete_change start
        Effect.andThen(KeteToolEnv.forSession({ ...guard.toolEnv, unattended: true }, owner.id, input.env)),
        Effect.tap((env) => Effect.sync(() => (input.env = env))),
        Effect.andThen(
          guard.sandbox.prepare(input, owner.id, undefined, ({ action: ask, reason }) =>
            permission
              .assert({
                action: ask,
                resources: [action.command],
                save: [],
                metadata: { command: action.command, unattended: true, ...(reason ? { reason } : {}) },
                sessionID: owner.id,
                agent: owner.agent,
              })
              .pipe(Effect.provideService(Permission.Unattended, [{ action: ask, resource: "*", effect: "deny" }])),
          ),
        ),
        Effect.map((prepared) => void (sandboxed = prepared)),
        // kete_change end
      ),
  ).pipe(Effect.onError(() => release)) // kete_change
  return shell.result(info).pipe(
    Effect.onInterrupt(() => shell.stop(info.id, "killed").pipe(Effect.ignore)),
    Effect.ensuring(release), // kete_change
  )
})
