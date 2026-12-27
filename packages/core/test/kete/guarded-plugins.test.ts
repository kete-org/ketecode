// Configuration (a trusted project's too) can remove plugins, but not the ones that enforce policy and permissions.
import path from "path"
import fs from "fs/promises"
import { expect } from "bun:test"
import { Effect } from "effect"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { KeteAgentSync } from "@opencode/core/kete/sync/plugin"
import { KeteBudgetRule } from "@opencode/core/kete/budget-rule"
import { KeteHooks } from "@opencode/core/kete/hooks"
import { KetePermissionCeiling } from "@opencode/core/kete/permission-ceiling"
import { KetePermissionMode } from "@opencode/core/kete/permission-mode"
import { KeteSessionMove } from "@opencode/core/kete/session-move"
import { KeteTodo } from "@opencode/core/kete/todo"
import { KeteWorktrees } from "@opencode/core/kete/worktrees"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { AbsolutePath } from "@opencode/core/schema"
import { Global } from "@opencode/util/global"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([LocationServiceMap.node, Global.node]), [
    Global.node.replace(tempGlobalLayer),
    offlineModels,
  ]),
)

const enforcement = [
  KeteAgentSync.Plugin.id,
  KetePermissionMode.Plugin.id,
  KetePermissionCeiling.Plugin.id,
  KeteSessionMove.Plugin.id,
  KeteWorktrees.Plugin.id,
  KeteBudgetRule.Plugin.id,
  KeteHooks.Plugin.id,
]

for (const [name, plugins] of [
  ["-*", ["-*"]],
  ["-kete.*", ["-kete.*"]],
  ["their names", enforcement.map((id) => `-${id}`)],
] as const)
  it.live(`removing ${name} leaves policy and permission plugins on`, () =>
    Effect.gen(function* () {
      const folder = yield* tmpdirScoped()
      const directory = AbsolutePath.make(yield* Effect.promise(() => fs.realpath(folder.path)))
      const global = yield* Global.Service
      yield* Effect.promise(async () => {
        await fs.mkdir(global.config, { recursive: true })
        await fs.writeFile(path.join(global.config, "kete.json"), JSON.stringify({ plugins: [...plugins, `-${KeteTodo.Plugin.id}`] }))
      })
      const locations = yield* LocationServiceMap.Service
      const ref = Location.Ref.make({ directory })
      const active = yield* Effect.gen(function* () {
        const registry = yield* Plugin.Service
        yield* registry.awaitActivation
        return (yield* registry.list()).map((plugin) => String(plugin.id))
      }).pipe(Effect.provide(locations.get(ref)), Effect.ensuring(locations.invalidate(ref)))
      // Proves the removal was read at all.
      expect(active).not.toContain(KeteTodo.Plugin.id)
      expect(enforcement.filter((id) => !active.includes(id))).toEqual([])
    }),
  )
