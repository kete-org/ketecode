#!/usr/bin/env bun

// kete_change start: must stay the first import (KETE_* env bridge runs before any module reads env)
import "./kete/env-bridge"
import "./kete/offline-startup"
import { KeteUpdater } from "./kete/updater"
// kete_change end
import { ensurePluginRuntime } from "@opencode/plugin/runtime"
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Cause, Effect } from "effect"
import { defaultTeardown, getErrorReported } from "effect/Runtime"
import { Commands } from "./commands/commands"
import { Runtime } from "./framework/runtime"
import { Observability } from "@opencode/util/observability"
// import { Updater } from "./services/updater" // kete_change: the Updater layer is KeteUpdater.layer
import { OPENCODE_ARTIFACT, OPENCODE_CHANNEL, OPENCODE_LOCAL, OPENCODE_VERSION } from "./version"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import { Config } from "./config"
import { Npm } from "@opencode/util/npm"
import { EffectFlock } from "@opencode/util/effect-flock"
import { Heap } from "./heap"
import { CpuProfile } from "./cpu-profile"
import { ShutdownDeadline } from "./shutdown-deadline"

// Keep requests to the local service off any proxy. Bun reads lowercase `no_proxy` alone whenever it is set, so both
// spellings get the same merged list.
const noProxy = [
  ...new Set(
    [process.env.NO_PROXY, process.env.no_proxy, "127.0.0.1,localhost,::1"].flatMap((value) =>
      (value ?? "").split(",").flatMap((entry) => entry.trim() || []),
    ),
  ),
].join(",")

process.env.NO_PROXY = noProxy
process.env.no_proxy = noProxy

// The pane's OSC 7577 program resume token must not reach any child: the service, shells or session environments.
delete process.env.OSC7577_TOKEN

ensurePluginRuntime()

if (process.env.OPENCODE_SSH_ASKPASS_PORT) {
  const { askpass } = await import("./ssh-askpass")
  process.exit(await Effect.runPromise(askpass.pipe(Effect.provide(NodeServices.layer))))
}

let terminated = false

// `service set <key> <value>` and `service set env <name> <value>` carry secrets such as the password or a provider
// key; keep values out of the logged arguments. Flags and their values may come first, so find the pair anywhere.
const args = process.argv.slice(2)
const set = args.findIndex((arg, index) => arg === "service" && args[index + 1] === "set")
const kept = set === -1 ? args.length : set + (args[set + 2] === "env" ? 4 : 3)
const loggedArgs = args.map((arg, index) => (index < kept ? arg : "<redacted>"))

const Handlers = Runtime.handlers(Commands, {
  $: () => import("./commands/handlers/default"),
  upgrade: () => import("./kete/upgrade"), // kete_change
  uninstall: () => import("./kete/uninstall-disabled"), // kete_change
  login: () => import("./kete/login"), // kete_change
  logout: () => import("./kete/logout"), // kete_change
  whoami: () => import("./kete/whoami"), // kete_change
  usage: () => import("./kete/billing").then((module) => ({ default: module.usageCommand })), // kete_change
  billing: () => import("./kete/billing"), // kete_change
  // kete_change start: `kete org` (kete/org.ts)
  org: {
    list: () => import("./kete/org"),
    switch: () => import("./kete/org").then((module) => ({ default: module.switchCommand })),
  },
  // kete_change end
  sandbox: () => import("./kete/sandbox"), // kete_change
  completion: () => import("./kete/completion-command"), // kete_change
  bug: () => import("./kete/bug"), // kete_change
  doctor: () => import("./kete/doctor"), // kete_change
  share: () => import("./kete/share"), // kete_change
  unshare: () => import("./kete/share").then((module) => ({ default: module.unshareCommand })), // kete_change
  "terminal-setup": () => import("./kete/terminal-setup"), // kete_change
  sync: () => import("./kete/sync"), // kete_change
  // kete_change start: `kete job run` (kete/job.ts)
  job: { run: () => import("./kete/job") },
  // kete_change end
  acp: () => import("./commands/handlers/acp"),
  api: () => import("./commands/handlers/api"),
  auth: {
    list: () => import("./commands/handlers/auth/list"),
    login: () => import("./commands/handlers/auth/login"),
    logout: () => import("./commands/handlers/auth/logout"),
    export: () => import("./commands/handlers/auth/export"),
    import: () => import("./commands/handlers/auth/import"),
    switch: () => import("./commands/handlers/auth/switch"),
  },
  // kete_change: upstream's hidden `login` alias is not kept; `kete login` signs in to Kete Code
  debug: {
    agents: () => import("./commands/handlers/debug/agents"),
    config: () => import("./commands/handlers/debug/config"),
    "heap-dump": () => import("./commands/handlers/debug/heap-dump"),
    paths: () => import("./commands/handlers/debug/paths"),
  },
  mcp: {
    list: () => import("./commands/handlers/mcp/list"),
    add: () => import("./commands/handlers/mcp/add"),
    presets: () => import("./kete/mcp-presets-command"), // kete_change
    auth: () => import("./commands/handlers/mcp/auth"),
    logout: () => import("./commands/handlers/mcp/logout"),
  },
  plugin: {
    list: () => import("./commands/handlers/plugin/list"),
    add: () => import("./commands/handlers/plugin/add"),
    check: () => import("./commands/handlers/plugin/check"),
    update: () => import("./commands/handlers/plugin/update"),
    remove: () => import("./commands/handlers/plugin/remove"),
  },
  // kete_change start: `kete trust` (kete/trust.ts)
  trust: {
    $: () => import("./kete/trust"),
    list: () => import("./kete/trust").then((module) => ({ default: module.listCommand })),
    add: () => import("./kete/trust").then((module) => ({ default: module.addCommand })),
    remove: () => import("./kete/trust").then((module) => ({ default: module.removeCommand })),
  },
  // kete_change end
  // kete_change start: `kete skill` (kete/skill.ts)
  skill: {
    add: () => import("./kete/skill").then((module) => ({ default: module.addCommand })),
    list: () => import("./kete/skill").then((module) => ({ default: module.listCommand })),
    update: () => import("./kete/skill").then((module) => ({ default: module.updateCommand })),
    remove: () => import("./kete/skill").then((module) => ({ default: module.removeCommand })),
  },
  // kete_change end
  // kete_change start: `kete bundle` (kete/bundle.ts)
  bundle: {
    install: () => import("./kete/bundle").then((module) => ({ default: module.installCommand })),
    list: () => import("./kete/bundle").then((module) => ({ default: module.listCommand })),
    update: () => import("./kete/bundle").then((module) => ({ default: module.updateCommand })),
    remove: () => import("./kete/bundle").then((module) => ({ default: module.removeCommand })),
    marketplace: {
      add: () => import("./kete/bundle").then((module) => ({ default: module.marketplaceAddCommand })),
      list: () => import("./kete/bundle").then((module) => ({ default: module.marketplaceListCommand })),
      remove: () => import("./kete/bundle").then((module) => ({ default: module.marketplaceRemoveCommand })),
    },
  },
  // kete_change end
  // kete_change start: `kete models pull` (kete/models-pull.ts)
  models: { $: () => import("./commands/handlers/models"), pull: () => import("./kete/models-pull") },
  // kete_change end
  stats: () => import("./commands/handlers/stats"),
  mini: () => import("./commands/handlers/mini"),
  run: () => import("./commands/handlers/run"),
  machine: {
    add: () => import("./commands/handlers/machine/add"),
    list: () => import("./commands/handlers/machine/list"),
    remove: () => import("./commands/handlers/machine/remove"),
    update: () => import("./commands/handlers/machine/update"),
  },
  pair: () => import("./commands/handlers/pair"),
  reload: () => import("./commands/handlers/reload"),
  session: {
    list: () => import("./commands/handlers/session/list"),
    delete: () => import("./commands/handlers/session/delete"),
    export: () => import("./commands/handlers/session/export"),
    import: () => import("./commands/handlers/session/import"),
  },
  service: {
    start: () => import("./commands/handlers/service/start"),
    restart: () => import("./commands/handlers/service/restart"),
    status: () => import("./commands/handlers/service/status"),
    stop: () => import("./commands/handlers/service/stop"),
    get: () => import("./commands/handlers/service/get"),
    set: () => import("./commands/handlers/service/set"),
    unset: () => import("./commands/handlers/service/unset"),
  },
  serve: () => import("./commands/handlers/serve"),
})

Effect.gen(function* () {
  yield* Heap.listen
  yield* CpuProfile.listen
  yield* ShutdownDeadline.install()
  // runMain reports every signal interruption as 130; remember a SIGTERM so the exit code is 143.
  process.once("SIGTERM", () => {
    terminated = true
  })
  const runFork = Effect.runForkWith(yield* Effect.context<never>())
  const uncaughtException = (cause: Error, origin: "uncaughtException" | "unhandledRejection") => {
    runFork(Effect.logError("uncaught exception", { cause, origin }))
  }
  const unhandledRejection = (cause: unknown) => {
    runFork(Effect.logError("unhandled rejection", { cause }))
  }
  process.on("uncaughtException", uncaughtException)
  process.on("unhandledRejection", unhandledRejection)
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      process.off("uncaughtException", uncaughtException)
      process.off("unhandledRejection", unhandledRejection)
    }),
  )
  yield* Effect.logInfo("cli starting", {
    version: OPENCODE_VERSION,
    channel: OPENCODE_CHANNEL,
    local: OPENCODE_LOCAL,
    args: loggedArgs,
  })
  return yield* Runtime.run(Commands, Handlers, { version: OPENCODE_VERSION })
}).pipe(
  Effect.catchCause((cause) =>
    Effect.logError("cli process failed", {
      cause,
      args: loggedArgs,
    }).pipe(Effect.andThen(Effect.failCause(cause))),
  ),
  Effect.annotateLogs({ role: "cli" }),
  Effect.provide(Config.layer),
  Effect.provide(KeteUpdater.layer), // kete_change
  Effect.provide(
    LayerNode.compile(LayerNode.group([Global.node, AppProcess.node, Npm.node, EffectFlock.node]), {
      replacements: [
        Global.node.replace(
          Global.layerWith(process.env.OPENCODE_CONFIG_DIR ? { config: process.env.OPENCODE_CONFIG_DIR } : {}),
        ),
      ],
    }),
  ),
  Effect.provide(
    Observability.layer({
      endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT,
      headers: process.env.OTEL_EXPORTER_OTLP_HEADERS,
      client: process.env.OPENCODE_CLIENT ?? OPENCODE_ARTIFACT,
      version: OPENCODE_VERSION,
      channel: OPENCODE_CHANNEL,
    }),
  ),
  Effect.provide(NodeServices.layer),
  Effect.scoped,
  // runMain's default reporter logs the fatal cause to stdout. Write it to stderr instead: the
  // desktop and `Service.ensure` only capture stderr from `serve --service`, so this is the only
  // channel through which a startup failure's reason reaches the user.
  Effect.tapCause((cause) =>
    Effect.sync(() => {
      if (Cause.hasInterruptsOnly(cause)) return
      if (!getErrorReported(Cause.squash(cause))) return
      process.stderr.write(Cause.pretty(cause) + "\n")
    }),
  ),
  NodeRuntime.runMain({
    disableErrorReporting: true,
    teardown: (exit) =>
      defaultTeardown(exit, (code) => {
        // Commands report failures through process.exitCode.
        const status = code === 0 ? (process.exitCode ?? 0) : code === 130 && terminated ? 143 : code
        // process.exit drops output still queued for a pipe; ending the streams waits for it.
        void Promise.all(
          [process.stdout, process.stderr].map((stream) => new Promise<void>((resolve) => stream.end(() => resolve()))),
        ).then(() => process.exit(status))
      }),
  }),
)
