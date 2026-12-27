export * as PluginInternal from "./internal.js"

import type { Plugin } from "@opencode/plugin/effect/plugin"
import { LayerNode } from "@opencode/util/effect/layer-node"
import type { Generation } from "./service.js"
import { httpClient, httpFetch } from "@opencode/util/effect/app-node-platform"
import { AppProcess } from "@opencode/util/process"
import { Context, Effect, Scope } from "effect"
import { Agent } from "../agent.js"
import { App } from "../app.js"
import { Artifact } from "../artifact.js"
import { BlobStore } from "../blob-store.js"
import { Model } from "../model.js"
import { Provider } from "../provider.js"
import { Command } from "../command.js"
import { Config } from "../config.js"
import { Credential } from "../credential.js"
import { EnvSecret } from "../env-secret.js"
import { aiClient } from "../effect/app-node-platform.js"
import { ConfigAgentPlugin } from "../config/plugin/agent.js"
import { ConfigCommandPlugin } from "../config/plugin/command.js"
import { ConfigFormatterPlugin } from "../config/plugin/formatter.js"
import { ConfigIdentityPlugin } from "../config/plugin/identity.js"
import { ConfigInstructionPlugin } from "../config/plugin/instruction.js"
import { ConfigMcpPlugin } from "../config/plugin/mcp.js"
import { ConfigObservers } from "../config/plugin/observers.js"
import { ConfigProviderPlugin } from "../config/plugin/provider.js"
import { ConfigPolicyPlugin } from "../config/plugin/policy.js"
import { ConfigReferencePlugin } from "../config/plugin/reference.js"
import { ConfigSessionSearchPlugin } from "../config/plugin/session-search.js"
import { ConfigSkillPlugin } from "../config/plugin/skill.js"
import { VideoGeneration } from "../video-generation.js"
import { Worktree } from "../worktree.js"
import { WorktreeStrategies } from "../worktree/strategies.js"
import { Bus } from "../bus.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { FileMutation } from "../file-mutation.js"
import { FileWrite } from "../file-write.js"
import { Flag } from "../flag.js"
import { Formatter } from "../formatter.js"
import { Generate } from "../generate.js"
import { Form } from "../form.js"
import { FileSystem } from "../filesystem.js"
import { LocationWatcherPolicy } from "../filesystem/location-watcher-policy.js"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Identity } from "../identity.js"
import { Image } from "../image.js"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Integration } from "../integration.js"
import { Job } from "../job.js"
import { KV } from "../kv.js"
import { Location } from "../location.js"
import { Machines } from "../machine/machines.js"
import { ModelsDev } from "../models-dev.js"
import { Mcp } from "../mcp/index.js"
import { Npm } from "@opencode/util/npm"
import { Permission } from "../permission.js"
import { Reference } from "../reference.js"
import { WebSearch } from "../websearch.js"
import { Ripgrep } from "../ripgrep.js"
import { RipgrepBinary } from "../ripgrep/binary.js"
import { Automation } from "../automation.js"
import { Session } from "../session.js"
import { SessionCompaction } from "../session/compaction.js"
import { SessionInstructions } from "../session/instructions.js"
import { SessionSearch } from "../session/search.js"
import { SessionSearchBuild } from "../session/search-build.js"
import { SubagentJob } from "../session/subagent-job.js"
import { SharedCache } from "../shared-cache.js"
import { Shell } from "../shell.js"
import { ShellSelect } from "../shell/select.js"
import { Snapshot } from "../snapshot.js"
import { Skill } from "../skill.js"
import { SkillDiscovery } from "../skill/discovery.js"
import { Watcher } from "../filesystem/watcher.js"
import { PatchTool } from "../tool/plugin/patch.js"
import { EditTool } from "../tool/plugin/edit.js"
import { EnvSecretTool } from "../tool/plugin/env-secret.js"
import { GlobTool } from "../tool/plugin/glob.js"
import { GrepTool } from "../tool/plugin/grep.js"
import { ClassifyTool } from "../tool/plugin/classify.js"
import { ImageGenerateTool } from "../tool/plugin/image-generate.js"
import { VideoGenerateTool } from "../tool/plugin/video-generate.js"
import { CdTool } from "../tool/plugin/cd.js"
import { MachineTools } from "../tool/plugin/machine.js"
import { McpEventTools } from "../tool/plugin/mcp-events.js"
import { McpResourceTools } from "../tool/plugin/mcp-resource.js"
import { OpenCodeTools } from "../tool/plugin/opencode.js"
import { QuestionTool } from "../tool/plugin/question.js"
import { ReadTool } from "../tool/plugin/read.js"
import { ArtifactTools } from "../tool/plugin/artifact.js"
import { AutomationTools } from "../tool/plugin/automation.js"
import { SessionInterruptTool } from "../tool/plugin/session-interrupt.js"
import { CancelTool } from "../tool/plugin/cancel.js"
import { SessionSearchTools } from "../tool/plugin/session-search.js"
import { ShellTool } from "../tool/plugin/shell.js"
import { SkillTool } from "../tool/plugin/skill.js"
import { SubagentTool } from "../tool/plugin/subagent.js"
import { CodeModeAgentsPlugin } from "../tool/plugin/codemode-agents.js"
import { CodeModeAgents } from "../codemode/agents.js"
import { CodeModeRepl } from "../codemode/repl.js"
// import { TodoTool } from "../tool/plugin/todo.js" // kete_change: not registered (KeteTodo owns todowrite)
import { Tool } from "../tool.js"
import { ToolOutput } from "../tool-output.js"
import { WebFetchTool } from "../tool/plugin/webfetch.js"
import { WebSearchTool } from "../tool/plugin/websearch.js"
import { WellKnown } from "../wellknown.js"
import { WriteTool } from "../tool/plugin/write.js"
import { AgentPlugin } from "./agent.js"
import BrowserPlugin from "@opencode/plugin-browser"
import { BrowserTunnelHost } from "@opencode/plugin-browser/experimental/tunnel-host"
import { BrowserTunnelGateway } from "../experimental/browser-tunnel.js"
import { CommandPlugin } from "./command.js"
import { IdentityPlugin } from "./identity.js"
import { ForkNoticePlugin } from "./fork-notice.js"
import { HomeMemoryPlugin } from "./home-memory.js"
import { PlanPlugin } from "./plan.js"
import { GoalPlugin } from "./goal.js"
import { ModelsDevPlugin } from "./models-dev.js"
import { McpCodeModeDefaultsPlugin } from "./mcp-codemode-defaults.js"
import { ProviderPlugins } from "./provider.js"
import { DynamicProviderPlugin } from "./provider/dynamic.js"
import { OpencodePlugin } from "./provider/opencode.js"
import { WebSearchPlugins } from "./websearch/index.js"
import { SkillPlugin } from "./skill.js"
import { McpSkillPlugin } from "./mcp-skill.js"
import { KeteSkillPlugin } from "../kete/skill.js" // kete_change
import { KeteGateway } from "../kete/gateway.js" // kete_change
import { KeteBudgetRule } from "../kete/budget-rule.js" // kete_change
import { KeteAttribution } from "../kete/attribution.js" // kete_change
import { KeteAgentSync } from "../kete/sync/plugin.js" // kete_change
import { KetePermissionMode } from "../kete/permission-mode.js" // kete_change
import { KeteSandbox } from "../kete/sandbox.js" // kete_change
import { KeteRoles } from "../kete/roles.js" // kete_change
import { KeteWorkAgent } from "../kete/work-agent.js" // kete_change
import { KeteSubagents } from "../kete/subagents.js" // kete_change
import { KeteWorktrees } from "../kete/worktrees.js" // kete_change
import { KetePermissionCeiling } from "../kete/permission-ceiling.js" // kete_change
import { KeteUnattended } from "../kete/unattended.js" // kete_change
import { KeteAddDirPlugin } from "../kete/add-dir-plugin.js" // kete_change
import { KeteJobPlugin } from "../kete/job-plugin.js" // kete_change
import { KeteLocalModels } from "../kete/local-models.js" // kete_change
import { KeteOffline } from "../kete/offline.js" // kete_change
import { KeteSessionMove } from "../kete/session-move.js" // kete_change
import { KeteStaleWrite } from "../kete/stale-write.js" // kete_change
import { KeteWorkflows } from "../kete/workflows.js" // kete_change
import { KeteNotebook } from "../kete/notebook.js" // kete_change
import { KeteTodo } from "../kete/todo.js" // kete_change
import { KeteLsp } from "../kete/lsp.js" // kete_change
import { KeteHooks } from "../kete/hooks.js" // kete_change
import { KeteMcpMentions } from "../kete/mcp-mentions.js" // kete_change
import { PermissionSaved } from "../permission/saved.js" // kete_change
import { Project } from "../project.js" // kete_change
import { KeteFolderTrust } from "../kete/folder-trust.js" // kete_change
import { KeteFolderTrustRpcPlugin } from "../kete/folder-trust/rpc.js" // kete_change
import { KeteDoctor } from "../kete/doctor.js" // kete_change
import { KeteHandshake } from "../kete/handshake.js" // kete_change
import { KeteContextBreakdown } from "../kete/context-breakdown.js" // kete_change
import { KeteGitCommands } from "../kete/git-commands.js" // kete_change
import { KeteLoop } from "../kete/loop.js" // kete_change
import { KeteOutputStyles } from "../kete/output-styles.js" // kete_change
import { KetePlanApproval } from "../kete/plan-approval.js" // kete_change
import { KeteAutoMemory } from "../kete/auto-memory.js" // kete_change
import { KeteMemoryFiles } from "../kete/memory-files.js" // kete_change
import { KeteShare } from "../kete/share/plugin.js" // kete_change
import { KeteAccount } from "../kete/account.js" // kete_change
import { KeteBillingPlugin } from "../kete/billing.js" // kete_change
import { KeteWorkMode } from "../kete/work-mode.js" // kete_change
import { VcsHgPlugin } from "./vcs/hg.js"
import { ToolInputRepairPlugin } from "./tool-input-repair.js"
import { OptimizePlugin } from "./optimize.js"
import { VcsGitPlugin } from "./vcs/git.js"
import { VerbosityPlugin } from "./verbosity.js"
import { WarmingPlugin } from "./warming.js"
import { WellKnownPlugin } from "../wellknown/plugin.js"

const nodes = [
  Agent.node,
  // Activation clears the ambient context, so built-ins see the configured build channel only through this.
  App.node,
  Artifact.node,
  AppProcess.node,
  BrowserTunnelGateway.node,
  BlobStore.node,
  CodeModeAgents.node,
  CodeModeRepl.node,
  Provider.node,
  Model.node,
  Command.node,
  Config.node,
  Credential.node,
  EnvSecret.node,
  Bus.node,
  Environment.node,
  FileAccess.node,
  FileMutation.node,
  FileWrite.node,
  Flag.node,
  Formatter.node,
  Generate.node,
  LocationWatcherPolicy.node,
  FileSystem.node,
  FSUtil.node,
  Global.node,
  httpClient,
  httpFetch,
  Identity.node,
  Image.node,
  InstructionDiscovery.node,
  Integration.node,
  Job.node,
  KV.node,
  aiClient,
  Location.node,
  Machines.node,
  ModelsDev.node,
  Mcp.node,
  Npm.node,
  Permission.node,
  PermissionSaved.node, // kete_change: KetePermissionCeiling
  Project.node, // kete_change: KeteWorktrees (the worktree setup script)
  KeteFolderTrust.node, // kete_change: ConfigAgentPlugin (an untrusted folder's agent permission rules)
  KeteContextBreakdown.node, // kete_change: KeteContextBreakdown.Plugin (/context)
  Form.node,
  Reference.node,
  WebSearch.node,
  Ripgrep.node,
  RipgrepBinary.node,
  Automation.node,
  Session.node,
  SessionCompaction.node,
  SessionInstructions.node,
  SessionSearch.node,
  SessionSearchBuild.node,
  SubagentJob.node,
  SharedCache.node,
  Shell.node,
  ShellSelect.node,
  Snapshot.node,
  Skill.node,
  SkillDiscovery.node,
  Tool.node,
  ToolOutput.node,
  Watcher.node,
  WellKnown.node,
  VideoGeneration.node,
  Worktree.node,
  WorktreeStrategies.node,
] as const

// Built-in plugins see exactly these nodes' services, each declared with its `service` so it can be picked.
export const requirements = LayerNode.group(nodes)

export type Requirements = LayerNode.Output<typeof requirements>

export type InternalPlugin = Plugin<Requirements | Scope.Scope>

const pre = [
  ToolInputRepairPlugin.Plugin,
  ConfigObservers.worktree,
  ConfigMcpPlugin.Plugin,
  McpCodeModeDefaultsPlugin.Plugin,
  WellKnownPlugin.Plugin,
  VcsGitPlugin.Plugin,
  AgentPlugin.Plugin,
  ForkNoticePlugin.Plugin,
  HomeMemoryPlugin.Plugin,
  PlanPlugin.Plugin,
  CommandPlugin.Plugin,
  GoalPlugin.Plugin,
  SkillPlugin.Plugin,
  VcsHgPlugin.Plugin,
  ModelsDevPlugin,
  ...ProviderPlugins,
  ...WebSearchPlugins,
  PatchTool.Plugin,
  ...OptimizePlugin.Plugins,
  VerbosityPlugin.Plugin,
  IdentityPlugin.Plugin,
  EditTool.Plugin,
  EnvSecretTool.Plugin,
  GlobTool.Plugin,
  GrepTool.Plugin,
  ImageGenerateTool.Plugin,
  VideoGenerateTool.Plugin,
  ClassifyTool.Plugin,
  OpenCodeTools.Plugin,
  McpEventTools.Plugin,
  McpResourceTools.Plugin,
  QuestionTool.Plugin,
  ReadTool.Plugin,
  ArtifactTools.Plugin,
  AutomationTools.Plugin,
  CancelTool.Plugin,
  CdTool.Plugin,
  MachineTools.Plugin,
  SessionInterruptTool.Plugin,
  SessionSearchTools.Plugin,
  ShellTool.Plugin,
  SkillTool.Plugin,
  SubagentTool.Plugin,
  CodeModeAgentsPlugin.Plugin,
  // TodoTool.Plugin, // kete_change: KeteTodo (below) owns the `todowrite` tool and the kete.todo RPC; see docs/upstream-patches.md
  WebFetchTool.Plugin,
  WebSearchTool.Plugin,
  WriteTool.Plugin,
  KeteNotebook.Plugin, // kete_change: view and edit Jupyter notebooks by cell; see kete/notebook.ts
  WarmingPlugin.Plugin,
  // kete_change: after SkillPlugin and OpenCodeTools; replaces their OpenCode-specific skills and namespace text
  KeteSkillPlugin.Plugin,
  // kete_change: after the catalog and provider plugins; gateway models copy their source provider's definitions
  KeteGateway.Plugin,
  // kete_change: after the provider plugins; replaces their OpenCode attribution headers with Kete Code's
  KeteAttribution.Plugin,
  // kete_change: starter role agents when not signed in to an organization; before KeteBudgetRule so they get its rule
  KeteRoles.Plugin,
  // kete_change: the hidden agent behind Work mode, for everyone (roles skip organization users); before KeteBudgetRule
  KeteWorkAgent.Plugin,
  // kete_change: after AgentPlugin, before configuration rules are appended (post); see kete/budget.ts
  KeteBudgetRule.Plugin,
  // kete_change: an unattended run's policy loosens "ask" to "allow"; before mode/ceiling so they can still tighten it back; see kete/unattended.ts
  KeteUnattended.PolicyPlugin,
  // kete_change: a session's extra folders (--add-dir, /add-dir) turn the default external_directory ask into allow; the other loosening hook, so before mode/ceiling; see kete/add-dir-plugin.ts
  KeteAddDirPlugin.Plugin,
  // kete_change: safe defaults and permission modes (only tighten); see kete/permission-mode.ts
  KetePermissionMode.Plugin,
  // kete_change: Work sessions only: files, tools, shell and network held to the Work profile (only denies); after both loosening hooks; see kete/work-mode.ts
  KeteWorkMode.Plugin,
  // kete_change: the OS sandbox's escapes always ask (Plan blocks them); its status RPC; see kete/sandbox.ts
  KeteSandbox.Plugin,
  // kete_change: stopping a session stops its running subagents; see kete/subagents.ts
  KeteSubagents.Plugin,
  // kete_change: guards worktree removal, keeps sessions out of subagent worktrees; see kete/worktrees.ts
  KeteWorktrees.Plugin,
  // kete_change: a subagent can't do more than the agents above it; see kete/permission-ceiling.ts
  KetePermissionCeiling.Plugin,
  // kete_change: checks on the model's session_move tool; see kete/session-move.ts
  KeteSessionMove.Plugin,
  // kete_change: a write can't overwrite a version of a file its session hasn't seen; see kete/stale-write.ts
  KeteStaleWrite.Plugin,
  // kete_change: configured workflows run as subagent steps; see kete/workflows.ts
  KeteWorkflows.Plugin,
  // kete_change: the session task list (`todowrite` tool, `kete.todo` RPC); see kete/todo.ts
  KeteTodo.Plugin,
  // kete_change: language server diagnostics appended to edit results; see kete/lsp.ts
  KeteLsp.Plugin,
  // kete_change: shell commands configured under kete.hooks (project hooks only once trusted); see kete/hooks.ts
  KeteHooks.Plugin,
  // kete_change: `@`-mentioned MCP resources read into the prompt (kete-mcp: attachments); see kete/mcp-mentions.ts
  KeteMcpMentions.Plugin,
  // kete_change: the `kete.folder.trust` RPC (the TUI loads project plugins only once trusted); see kete/folder-trust/rpc.ts
  KeteFolderTrustRpcPlugin.Plugin,
  // kete_change: the `kete.doctor` RPC (config file checks, folder trust) for `kete doctor` and /doctor; see kete/doctor.ts
  KeteDoctor.Plugin,
  // kete_change: the `kete.handshake` RPC (protocol number clients check before using a server); see kete/handshake.ts
  KeteHandshake.Plugin,
  // kete_change: built-in /commit and /pr prompt commands; see kete/git-commands.ts
  KeteGitCommands.Plugin,
  // kete_change: /loop repeats a task on the schedule engine; see kete/loop.ts
  KeteLoop.Plugin,
  // kete_change: kete.outputStyle text at the end of the system prompt; see kete/output-styles.ts
  KeteOutputStyles.Plugin,
  // kete_change: present_plan ends Plan mode once the user approves the plan; see kete/plan-approval.ts
  KetePlanApproval.Plugin,
] as const satisfies readonly InternalPlugin[]

const post = [
  ConfigInstructionPlugin.Plugin,
  // kete_change: CLAUDE.md, @path imports and nested memory files; runs after the plugin above, whose entries it rewrites; see kete/memory-files.ts
  KeteMemoryFiles.Plugin,
  // kete_change: auto memory (memory tool, /remember, /memory, notes loaded per session); see kete/auto-memory.ts
  KeteAutoMemory.Plugin,
  ConfigReferencePlugin.Plugin,
  ConfigAgentPlugin.Plugin,
  BrowserPlugin,
  ConfigCommandPlugin.Plugin,
  ConfigObservers.compaction,
  ConfigFormatterPlugin.Plugin,
  ConfigObservers.image,
  ConfigObservers.locationWatcher,
  ConfigObservers.shell,
  ConfigSessionSearchPlugin.Plugin,
  ConfigObservers.snapshot,
  ConfigObservers.toolOutput,
  ConfigSkillPlugin.CompatibilityPlugin,
  ConfigSkillPlugin.Plugin,
  McpSkillPlugin.Plugin,
  ConfigIdentityPlugin.Plugin,
  // kete_change: after the config agent, compatibility and skill plugins, so platform-managed agents and skills win over local ones with the same slug
  KeteAgentSync.Plugin,
  // kete_change: after the sync above, whose `retry` hook only vetoes agent errors; the balance, billing notices and out-of-credit handling; see kete/billing.ts
  KeteBillingPlugin.Plugin,
  ConfigProviderPlugin.Plugin,
  // Run the dynamic npm SDK loader after SDK, instance, and external plugins register their `sdk` hooks.
  DynamicProviderPlugin,
  ConfigObservers.websearch,
  ConfigPolicyPlugin.Plugin,
  // kete_change: after ConfigProviderPlugin, so a configured `capabilities.tools` is applied; local server status and no-tools models
  KeteLocalModels.Plugin,
  // kete_change: offline mode removes non-local models, remote MCP servers and web tools; adds no rules, so policy applies as online
  KeteOffline.Plugin,
  // kete_change: before KeteUnattended.Plugin; job mode disables every MCP server and every non-kete model
  KeteJobPlugin.Plugin,
  // kete_change: the `kete.share` RPC (/share, /unshare: a redacted session snapshot to the Kete portal); see kete/share/plugin.ts
  KeteShare.Plugin,
  // kete_change: the `kete.account` RPC (sign in and out from a client); see kete/account.ts
  KeteAccount.Plugin,
  // kete_change: last, after every hook that could still turn "ask" into "allow"; see kete/unattended.ts
  KeteUnattended.Plugin,
  // kete_change: after every other hook: marks a shell request a person will approve (network in the OS sandbox); see kete/sandbox.ts
  KeteSandbox.ApprovalPlugin,
  // kete_change: last, so its `context` hook sees what every other hook added; the `kete.context` RPC (/context); see kete/context-breakdown.ts
  KeteContextBreakdown.Plugin,
] as const satisfies readonly InternalPlugin[]

// Repository config must not switch off policy enforcement or the Console connection that delivers
// organization statements, so plugin remove operations skip these IDs.
// kete_change start: an unattended run's fail-closed policy must not be removable by repository config (ADR 0008)
export const guarded: ReadonlySet<string> = new Set([
  OpencodePlugin.id,
  ConfigPolicyPlugin.Plugin.id,
  KeteUnattended.PolicyPlugin.id,
  KeteAddDirPlugin.Plugin.id,
  KeteUnattended.Plugin.id,
  KeteJobPlugin.Plugin.id,
  KeteOffline.Plugin.id,
  KeteSandbox.Plugin.id,
  KeteSandbox.ApprovalPlugin.id,
  KeteWorkMode.Plugin.id,
  // Organization policy, the permission modes and ceiling, and the hooks that check or refuse actions
  KeteAgentSync.Plugin.id,
  KetePermissionMode.Plugin.id,
  KetePermissionCeiling.Plugin.id,
  KeteSessionMove.Plugin.id,
  KeteWorktrees.Plugin.id,
  KeteBudgetRule.Plugin.id,
  KeteHooks.Plugin.id,
])
// kete_change end

export const list = Effect.fn("PluginInternal.list")(function* () {
  // Capture only services; activation supplies the child Scope and batching context.
  const context = Context.pick(...nodes.map((node) => node.service))(yield* Effect.context<Requirements>())
  const gateway = Context.get(context, BrowserTunnelGateway.Service)
  const flags = Context.get(context, Flag.Service)
  const browserContext = Context.add(
    context,
    BrowserTunnelHost.Reference,
    gateway.hostForLocation(flags.enabled("browser_stream_tunnel")),
  )
  const resolve = (plugins: readonly InternalPlugin[]) =>
    plugins.map(
      (plugin) =>
        ({
          id: plugin.id,
          effect: (host) =>
            plugin.effect(host).pipe(Effect.provide(plugin.id === BrowserPlugin.id ? browserContext : context)),
          revision: "internal",
          source: { type: "builtin" },
        }) satisfies Generation,
    )
  return {
    pre: resolve(pre),
    post: resolve(post),
  }
})
