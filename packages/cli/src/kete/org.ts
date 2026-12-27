// `kete org list` and `kete org switch`: see ./org-flow.ts.
import { Brand } from "@opencode/util/kete/brand"
import { Effect, Option } from "effect"
import { Commands } from "../commands/commands"
import { Runtime } from "../framework/runtime"
import { handlePromptErrors, openUrl } from "../ui/prompt"
import { AccountIO } from "./account-io"
import { KeteCliOffline } from "./offline"
import { OrgFlow } from "./org-flow"

const attempt = (work: () => Promise<void>) =>
  Effect.tryPromise({ try: work, catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))) }).pipe(
    handlePromptErrors,
  )

export default Runtime.handler(
  Commands.commands.org.commands.list,
  Effect.fn("cli.kete.org.list")(function* (input: Runtime.Input<typeof Commands.commands.org.commands.list>) {
    if (KeteCliOffline.refused(`${Brand.cliName} org list`)) return
    const io = yield* AccountIO.make()
    yield* attempt(() => OrgFlow.list(io, { json: input.format === "json" }))
  }),
)

export const switchCommand = Runtime.handler(
  Commands.commands.org.commands.switch,
  Effect.fn("cli.kete.org.switch")(function* (input: Runtime.Input<typeof Commands.commands.org.commands.switch>) {
    if (KeteCliOffline.refused(`${Brand.cliName} org switch`)) return
    const io = yield* AccountIO.make()
    const run = Effect.runPromiseWith(yield* Effect.context<never>())
    yield* attempt(() =>
      OrgFlow.change(io, input.organization, {
        port: Option.getOrUndefined(input.port),
        open: input.noBrowser ? undefined : (url) => run(openUrl(url)),
        ssh: Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY),
      }),
    )
  }),
)
