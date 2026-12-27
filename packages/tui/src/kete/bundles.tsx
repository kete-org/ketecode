// `/bundle` (and "Plugin bundles" in the command palette): browse the marketplaces added to Kete Code, and
// install, update and remove bundles (docs/bundles.md) for you, not for a project. The work and every word of
// the approval come from the CLI's flow (`kete bundle`), handed in as `app.bundles`; this only shows them.
// Not registered when it is missing: a TUI attached to a server elsewhere would install on the wrong computer.

import { TextAttributes, type ScrollBoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { Plugin } from "@opencode/plugin/tui"
import { createResource, createSignal, onCleanup, onMount, Show } from "solid-js"
import { Keymap } from "../context/keymap"
import { useTuiApp } from "../context/runtime"
import { useTheme } from "../context/theme"
import { useDialog } from "../ui/dialog"
import { DialogPrompt } from "../ui/dialog-prompt"
import { DialogSelect } from "../ui/dialog-select"

export const COMMAND = "kete.bundles"
export const SLASH = "bundle"
export const TITLE = "Plugin bundles"

export interface BundleIO {
  /** Text for the person, already safe to show. */
  readonly out: (text: string) => void
  readonly confirm: (question: string) => Promise<boolean>
}

export type BundleAction =
  | { readonly type: "install"; readonly bundle: string; readonly marketplace: string }
  | { readonly type: "update" | "remove"; readonly bundle: string }
  | { readonly type: "marketplace-add"; readonly source: string }
  | { readonly type: "marketplace-remove"; readonly marketplace: string }

export interface Bundles {
  readonly overview: () => Promise<{
    readonly marketplaces: ReadonlyArray<{ readonly name: string; readonly source: string }>
    readonly bundles: ReadonlyArray<{ readonly name: string; readonly version?: string; readonly marketplace: string }>
  }>
  /** The bundles a marketplace has now (it is fetched). */
  readonly browse: (marketplace: string) => Promise<ReadonlyArray<string>>
  /** Reports problems through `out`. */
  readonly run: (action: BundleAction, io: BundleIO) => Promise<void>
}

const failure = (error: unknown) => (error instanceof Error ? error.message : String(error))

function DialogOverview(props: { bundles: Bundles }) {
  const dialog = useDialog()
  const [data] = createResource(props.bundles.overview)
  const run = (title: string, action: BundleAction) => dialog.replace(() => <DialogRun bundles={props.bundles} title={title} action={action} />)
  const back = () => dialog.replace(() => <DialogOverview bundles={props.bundles} />)
  const add = () =>
    dialog.replace(() => (
      <DialogPrompt
        title="Add a marketplace"
        placeholder="owner/repo, a git URL or a folder"
        onConfirm={(source) => source.trim() && run("Add a marketplace", { type: "marketplace-add", source: source.trim() })}
        onCancel={back}
      />
    ))
  const installed = (name: string) =>
    dialog.replace(() => (
      <DialogSelect
        title={name}
        renderFilter={false}
        options={[
          { title: "Update", value: "update" as const },
          { title: "Remove", value: "remove" as const },
        ]}
        onSelect={(option) => run(`${option.title} ${name}`, { type: option.value, bundle: name })}
      />
    ))
  return (
    <DialogSelect
      title={TITLE}
      emptyView={<Message text={data.error ? failure(data.error) : "Loading…"} />}
      options={
        data.error || !data()
          ? []
          : [
              ...data()!.bundles.map((item) => ({
                title: item.name,
                description: item.version,
                value: `bundle:${item.name}`,
                category: "Installed",
                onSelect: () => installed(item.name),
              })),
              ...data()!.marketplaces.map((item) => ({
                title: item.name,
                description: item.source,
                value: `marketplace:${item.name}`,
                category: "Marketplaces",
                onSelect: () => dialog.replace(() => <DialogMarketplace bundles={props.bundles} name={item.name} />),
              })),
              { title: "Add a marketplace…", value: "add", category: "Marketplaces", onSelect: add },
            ]
      }
    />
  )
}

function DialogMarketplace(props: { bundles: Bundles; name: string }) {
  const dialog = useDialog()
  const [data] = createResource(async () => {
    const [names, overview] = await Promise.all([props.bundles.browse(props.name), props.bundles.overview()])
    return { names, installed: new Set(overview.bundles.map((item) => item.name)) }
  })
  const run = (title: string, action: BundleAction) => dialog.replace(() => <DialogRun bundles={props.bundles} title={title} action={action} />)
  return (
    <DialogSelect
      title={`Marketplace ${props.name}`}
      emptyView={<Message text={data.error ? failure(data.error) : "Fetching the marketplace…"} />}
      options={[
        ...(data.error || !data() ? [] : data()!.names).map((name) => ({
          title: name,
          description: data()!.installed.has(name) ? "installed" : undefined,
          value: `bundle:${name}`,
          category: "Bundles",
          onSelect: () =>
            data()!.installed.has(name)
              ? run(`Update ${name}`, { type: "update", bundle: name })
              : run(`Install ${name}`, { type: "install", bundle: name, marketplace: props.name }),
        })),
        ...(data.loading
          ? []
          : [
              {
                title: "Remove this marketplace",
                value: "remove",
                category: "Marketplace",
                onSelect: () => run(`Remove marketplace ${props.name}`, { type: "marketplace-remove", marketplace: props.name }),
              },
            ]),
      ]}
    />
  )
}

function Message(props: { text: string }) {
  const theme = useTheme().surface("dialog")
  return (
    <box paddingLeft={4} paddingRight={4}>
      <text fg={theme.text.muted}>{props.text}</text>
    </box>
  )
}

/** What the flow says, and its question. Closing the dialog answers no. */
export function DialogRun(props: { bundles: Bundles; title: string; action: BundleAction }) {
  const dialog = useDialog()
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const [text, setText] = createSignal("")
  const [question, setQuestion] = createSignal<{ text: string; answer: (yes: boolean) => void }>()
  const [done, setDone] = createSignal(false)
  let closed = false
  let scroll: ScrollBoxRenderable | undefined
  // The question below must stay on screen, however long the text above it is.
  const height = () => Math.max(3, dimensions().height - 12)
  const answer = (yes: boolean) => {
    const current = question()
    setQuestion(undefined)
    current?.answer(yes)
  }

  onMount(() => {
    dialog.setSize("xlarge")
    dialog.setCentered(true)
    void props.bundles
      .run(props.action, {
        out: (value) => void setText((current) => current + value),
        confirm: (value) => (closed ? Promise.resolve(false) : new Promise((resolve) => setQuestion({ text: value, answer: resolve }))),
      })
      .catch((error: unknown) => void setText((current) => `${current}${failure(error)}\n`))
      .finally(() => setDone(true))
  })
  onCleanup(() => {
    closed = true
    answer(false)
  })

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "y", title: "Yes", group: "Dialog", run: () => answer(true) },
      { bind: "n", title: "No", group: "Dialog", run: () => answer(false) },
      { bind: "up", title: "Scroll up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Page up", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Page down", group: "Dialog", run: () => scroll?.scrollBy(height()) },
    ],
  }))

  const key = (name: string, label: string, run: () => void) => (
    <text fg={theme.text.base} onMouseUp={run}>
      <span style={{ fg: theme.text.muted }}>{name} </span>
      {label}
    </text>
  )
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} gap={1}>
      <box flexDirection="row" justifyContent="space-between">
        <text attributes={TextAttributes.BOLD} fg={theme.text.base}>
          {props.title}
        </text>
        <text fg={theme.text.muted} onMouseUp={() => dialog.clear()}>
          esc
        </text>
      </box>
      {/* From the end: the flow puts what would run last, next to the question. */}
      <scrollbox
        maxHeight={height()}
        stickyScroll
        stickyStart="bottom"
        ref={(value: ScrollBoxRenderable) => (scroll = value)}
      >
        <text fg={theme.text.base} wrapMode="word">
          {text().trimEnd() || (done() ? "Nothing to do." : "Working…")}
        </text>
      </scrollbox>
      <Show when={question()} fallback={<Show when={done()}>{key("esc", "Close", () => dialog.clear())}</Show>}>
        {(current) => (
          <box gap={1}>
            <text fg={theme.text.base} attributes={TextAttributes.BOLD}>
              {current().text} <span style={{ fg: theme.text.muted }}>↑↓ to read all of it</span>
            </text>
            <box flexDirection="row" gap={3}>
              {key("y", "Yes", () => answer(true))}
              {key("n", "No", () => answer(false))}
            </box>
          </box>
        )}
      </Show>
    </box>
  )
}

function Command(props: { context: Plugin.Context }) {
  const bundles = useTuiApp().bundles
  const dialog = useDialog()
  if (!bundles) return null
  props.context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: COMMAND,
        title: TITLE,
        group: "System",
        slash: { name: SLASH },
        palette: true,
        run: () => dialog.replace(() => <DialogOverview bundles={bundles} />),
      },
    ],
  }))
  return null
}

export default Plugin.define({
  id: "kete.bundles",
  setup(context) {
    context.ui.slot({ append: "app", render: () => <Command context={context} /> })
  },
})
