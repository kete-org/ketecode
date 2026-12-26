// The web UI inside the Kete Code editor clients: the VS Code extension (an iframe named "kete-vscode",
// packages/kete-vscode/src/chat.ts) and the JetBrains plugin (a JCEF page,
// packages/kete-jetbrains). How each one is detected and talked to lives in ./ide-host.ts; nothing
// here does anything in a plain browser tab.
//
// - To the editor: when the user opens a changed file in the review, the extension opens its diff.
// - From the editor: the chat opens a new session for the VS Code workspace folder when it would show
//   Home, and "Send Selection/File to Chat" adds the file (and lines) to the prompt's context, the
//   same as the web UI's own "Add selection to context". Context sent before a prompt box exists
//   waits here until one mounts.
//
// Messages carry only workspace-relative paths and line numbers. Incoming ones are accepted only from
// the editor (ide-host.ts); the editor checks every path it receives.

import { useLocation, useNavigate } from "@solidjs/router"
import { createEffect, on, onCleanup, onMount } from "solid-js"
import { OPEN_DIFF_EVENT, openDiffPath } from "@opencode/gui-plugins/kete/open-diff"
import { useComposerState } from "@/composer/persistence"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useTabs } from "@/shell/tabs/tabs"
import { openNotificationSession } from "@/shell/notifications/notification"
import { useTheme } from "@opencode/ui/theme/context"
import { KeteVSCodeTheme } from "./vscode-theme"
import "./tokens.css"
import { contextItemKey, type FileContextItem } from "@/composer/schema"
import {
  contextMessage,
  editorContextMessage,
  isNewSessionMessage,
  openSessionMessage,
  panelMessage,
  workspaceMessage,
  type ContextMessage,
} from "./vscode-messages"
import { editorPassword } from "./editor-pairing"
import { updatePanelState } from "./panel-state"
import { currentHost, onHostMessage, postToHost } from "./ide-host"

// Per page load: context waiting for a prompt box, how many prompt boxes are listening, and the
// editor's current file/selection (shown as one context chip that follows the editor).
const pending: ContextMessage[] = []

const composers = { count: 0 }

interface WorkspaceState {
  directory?: string
  opened: boolean
  drafting: Promise<unknown>
}

interface EditorState {
  latest?: ContextMessage
}

const editor: EditorState = {}

function fileItem(message: ContextMessage): FileContextItem {
  return {
    type: "file",
    path: message.path,
    selection:
      message.startLine === undefined
        ? undefined
        : { startLine: message.startLine, startChar: 0, endLine: message.endLine ?? message.startLine, endChar: 0 },
  }
}

function embedded() {
  return currentHost() !== undefined
}

/** Asks the extension to show `path` (relative to the workspace) as a diff in the editor. */
export function openDiff(path: string) {
  if (!embedded()) return
  // The message holds nothing secret, and the editor validates the path.
  postToHost({ type: "kete.openDiff", path })
}

/** Dismisses one of the extension's notices; the panel hides it locally right away, and the
 *  extension's next `kete.panel` (after it persists the dismissal) is authoritative. */
export function dismissNotice(id: string) {
  if (!embedded()) return
  postToHost({ type: "kete.dismissNotice", id })
}

export function dismissCliHint() {
  if (!embedded()) return
  postToHost({ type: "kete.dismissCliHint" })
}

/** Mounted once in the app shell: opens the workspace and holds context until a prompt box exists. */
export function KeteVSCodeShell() {
  const global = useGlobal()
  const tabs = useTabs()
  const location = useLocation()
  const navigate = useNavigate()
  const servers = useServers()
  const theme = useTheme()
  // Sign in with the editor's link. Saved, so a reload stays signed in and an older password for this address loses.
  const password = embedded() ? editorPassword(window.location) : undefined

  if (password) servers.add({ type: "http", http: { url: window.location.origin, password } })

  // Tokens set from VS Code's theme, so a later theme can clear the ones it doesn't set.
  const applied = new Set<string>()

  const applyTheme = (next: KeteVSCodeTheme.VSCodeTheme) => {
    theme.setColorScheme(KeteVSCodeTheme.mode(next))
    const values = KeteVSCodeTheme.tokens(next)
    const root = document.documentElement

    for (const token of applied) if (!(token in values)) root.style.removeProperty(token)
    applied.clear()

    for (const [token, value] of Object.entries(values)) {
      root.style.setProperty(token, value)
      applied.add(token)
    }

    root.dataset.keteHost = currentHost() ?? "vscode"

    // High-contrast themes: panel.css falls back its surfaces/borders/text to the VS Code-mapped
    // tokens above (tokens.css), since a fixed brand palette can't guarantee their contrast.
    if (next.kind.startsWith("high-contrast")) root.dataset.keteContrast = "high"
    else delete root.dataset.keteContrast
    postToHost({ type: "kete.themeApplied", kind: next.kind, tokens: applied.size })
  }

  // The open session (from the route), for the extension's "Review Changes", diffs and session list.
  createEffect(() => {
    if (!embedded()) return
    const match = /\/session\/([^/]+)$/.exec(location.pathname)
    postToHost({ type: "kete.session", sessionID: match ? decodeURIComponent(match[1]!) : null })
  })
  onMount(() => {
    if (!embedded()) return

    if (password) navigate("/", { replace: true })

    // `drafting`: a new chat still being opened; a session opened meanwhile waits for it, so the later
    // request wins.
    const workspace: WorkspaceState = {
      opened: false,
      drafting: Promise.resolve(),
    }

    // The server this page was paired with (the extension's own), by origin.
    const connection = () =>
      global.servers
        .list()
        .find((conn) => "http" in conn && URL.canParse(conn.http.url) && new URL(conn.http.url).origin === window.location.origin)

    const serverContext = () => {
      const conn = connection()

      return conn && global.serverCtx(ServerConnection.key(conn))
    }

    const openWorkspace = (force = false) => {
      const conn = connection()
      const context = serverContext()

      if (!workspace.directory || !conn || !context || (!force && (workspace.opened || location.pathname !== "/"))) return
      workspace.opened = true
      const directory = workspace.directory
      // add() registers the folder's project on the server and marks it this client's last used one.
      workspace.drafting = context.projects
        .add(directory)
        .then(() => tabs.newDraft({ server: ServerConnection.key(conn), directory }))
        .catch(() => undefined)
    }

    // The folder can arrive before the server is ready, or while a reload is still leaving a tab that is gone.
    createEffect(on([() => location.pathname, serverContext], () => openWorkspace(), { defer: true }))

    const listener: Parameters<typeof onHostMessage>[0] = (data) => {
      const vscodeTheme = KeteVSCodeTheme.themeMessage(data)

      if (vscodeTheme) return applyTheme(vscodeTheme)
      // The extension's notices, CLI hint and platform/default-mode for the empty state.
      const panel = panelMessage(data)

      if (panel) return updatePanelState({ host: currentHost() ?? "vscode", ...panel })
      // Remember the editor's file while no prompt box is open; the next one shows it.
      const current = editorContextMessage(data)

      if (current !== undefined) {
        if (composers.count === 0) editor.latest = current ?? undefined

        return
      }

      // A session picked in the editor's session list, or from a link: show it (and don't open a
      // new one for the workspace instead).
      const sessionID = openSessionMessage(data)

      if (sessionID) {
        const conn = connection()

        if (!conn) return
        workspace.opened = true
        // As the web UI's own notifications open a session: as a tab, then selected.
        void workspace.drafting.then(() => openNotificationSession(tabs, ServerConnection.key(conn), sessionID))

        return
      }

      // "New chat" from the editor: a new session for the workspace, wherever the chat is.
      if (isNewSessionMessage(data)) {
        openWorkspace(true)

        return
      }

      const directory = workspaceMessage(data)

      if (directory) {
        workspace.directory = directory
        openWorkspace()

        return
      }

      const context = contextMessage(data)

      if (!context || composers.count > 0) return
      pending.push(context)
      openWorkspace()
    }

    onCleanup(onHostMessage(listener))

    // A file picked in the review panel also opens its diff in the editor.
    const onOpenDiff = (event: Event) => {
      const path = openDiffPath(event)

      if (path) openDiff(path)
    }

    window.addEventListener(OPEN_DIFF_EVENT, onOpenDiff)
    onCleanup(() => window.removeEventListener(OPEN_DIFF_EVENT, onOpenDiff))
    postToHost({ type: "kete.hello" })
  })

  return null
}

/** Mounted inside the composer providers of the session and new-session pages. */
export function KeteVSCodeBridge() {
  const prompt = useComposerState()

  const add = (message: ContextMessage) => {
    prompt.context.add(fileItem(message))
    postToHost({ type: "kete.contextAdded", path: message.path })
  }

  // The editor chip: replaced as the editor moves; a sent message consumes it like any context.
  const follow = (next: ContextMessage | undefined) => {
    const previous = editor.latest
    editor.latest = next

    if (previous) prompt.context.remove(contextItemKey(fileItem(previous)))

    if (next) prompt.context.add(fileItem(next))
    postToHost({ type: "kete.editorContextApplied", path: next?.path ?? null })
  }

  onMount(() => {
    if (!embedded()) return
    composers.count++
    pending.splice(0).forEach(add)

    // The editor's file arrived before this prompt box mounted (the shell kept it): show it, and tell
    // the editor it is applied, as `follow` does for later changes.
    if (editor.latest) {
      prompt.context.add(fileItem(editor.latest))
      postToHost({ type: "kete.editorContextApplied", path: editor.latest.path })
    }

    const listener: Parameters<typeof onHostMessage>[0] = (data) => {
      const current = editorContextMessage(data)

      if (current !== undefined) return follow(current ?? undefined)
      const message = contextMessage(data)

      if (message) add(message)
    }

    const unsubscribe = onHostMessage(listener)
    onCleanup(() => {
      composers.count--
      unsubscribe()
    })
  })

  return null
}
