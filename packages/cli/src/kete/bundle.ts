// `kete bundle …`: the command handlers for ./bundle-flow.ts (see there for the rules).

export * as KeteBundleCommand from "./bundle"

import { Effect, Option } from "effect"
import { Brand } from "@opencode/util/kete/brand"
import { Commands } from "../commands/commands"
import { Runtime } from "../framework/runtime"
import { KeteBundleFlow } from "./bundle-flow"
import { KeteSkillCommand } from "./skill"
import { EXIT } from "./source-fetch"

const deps = KeteSkillCommand.realDeps

const settle = (work: () => Promise<number>) =>
  Effect.promise(() =>
    work().catch((error: unknown) => {
      process.stderr.write(`${Brand.cliName} bundle: ${error instanceof Error ? error.message : String(error)}\n`)
      return EXIT.failed
    }),
  ).pipe(Effect.map((code) => void (process.exitCode = code)))

const bundle = Commands.commands.bundle.commands

export const installCommand = Runtime.handler(bundle.install, (input) =>
  settle(() => KeteBundleFlow.install(deps(), input.bundle, { project: input.project, yes: input.yes, skipExisting: input.skipExisting })),
)
export const listCommand = Runtime.handler(bundle.list, (input) => settle(() => KeteBundleFlow.list(deps(), { project: input.project })))
export const updateCommand = Runtime.handler(bundle.update, (input) =>
  settle(() => KeteBundleFlow.update(deps(), Option.getOrUndefined(input.bundle), { project: input.project, yes: input.yes })),
)
export const removeCommand = Runtime.handler(bundle.remove, (input) =>
  settle(() => KeteBundleFlow.remove(deps(), input.bundle, { project: input.project, yes: input.yes })),
)
export const marketplaceAddCommand = Runtime.handler(bundle.marketplace.commands.add, (input) =>
  settle(() => KeteBundleFlow.marketplaceAdd(deps(), { source: input.source, ref: Option.getOrUndefined(input.ref) })),
)
export const marketplaceListCommand = Runtime.handler(bundle.marketplace.commands.list, () => settle(() => KeteBundleFlow.marketplaceList(deps())))
export const marketplaceRemoveCommand = Runtime.handler(bundle.marketplace.commands.remove, (input) =>
  settle(() => KeteBundleFlow.marketplaceRemove(deps(), input.name)),
)
