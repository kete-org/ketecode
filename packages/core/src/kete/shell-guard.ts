// What Kete Code adds around a command the agent runs, for the two places that start one: the shell tool
// (tool/plugin/shell.ts) and a shell automation (automation/shell.ts): the environment without credentials
// (tool-env.ts) and the local OS sandbox (sandbox.ts).

export * as KeteShellGuard from "./shell-guard.js"

import path from "path"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Effect, Option } from "effect"
import { Config } from "../config.js"
import { Location } from "../location.js"
import type { Session } from "../session.js"
import { Shell } from "../shell.js"
import { KeteAddDir } from "./add-dir.js"
import { KeteSandbox } from "./sandbox.js"
import { KeteToolEnv } from "./tool-env.js"

export const make = Effect.fnUntraced(function* (sessions: Pick<Session.Interface, "get">) {
  const config = yield* Config.Service
  const global = yield* Global.Service
  const location = yield* Location.Service
  // Optional so upstream's tests need no new layer; without it no extra folder is writable (fails closed).
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FSUtil.Service))
  const session: KeteToolEnv.Lookup["session"] = (id) => sessions.get(id).pipe(Effect.option)
  const toolEnv: KeteToolEnv.Lookup = {
    session,
    config: Effect.map(config.entries(), (entries) => Config.latest(entries, "kete")),
  }
  return {
    toolEnv,
    sandbox: KeteSandbox.make({
      config,
      global,
      location: { workspace: location.project.directory, directory: location.directory, projectID: location.project.id },
      shellDirectory: path.join(global.data, Shell.DIRECTORY),
      // the session's extra folders (add-dir.ts) are writable, checked again on every command
      folders: fs && ((id) => KeteAddDir.live(fs, KeteAddDir.context(fs, location.directory), { session }, id)),
    }),
  }
})
