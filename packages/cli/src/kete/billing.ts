// `kete usage` and `kete billing`: see ./billing-flow.ts.
import { Effect } from "effect"
import { Commands } from "../commands/commands"
import { Runtime } from "../framework/runtime"
import { handlePromptErrors, openUrl } from "../ui/prompt"
import { AccountIO } from "./account-io"
import { BillingFlow } from "./billing-flow"
import { KeteCliOffline } from "./offline"

const attempt = (work: () => Promise<void>) =>
  Effect.tryPromise({ try: work, catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))) }).pipe(
    handlePromptErrors,
  )

export default Runtime.handler(
  Commands.commands.billing,
  Effect.fn("cli.kete.billing")(function* () {
    if (KeteCliOffline.refused("kete billing")) return
    const io = yield* AccountIO.make()
    yield* attempt(() => BillingFlow.open(io, (url) => Effect.runPromise(openUrl(url))))
  }),
)

export const usageCommand = Runtime.handler(
  Commands.commands.usage,
  Effect.fn("cli.kete.usage")(function* (input: Runtime.Input<typeof Commands.commands.usage>) {
    if (KeteCliOffline.refused("kete usage")) return
    const io = yield* AccountIO.make()
    yield* attempt(() => BillingFlow.usage(io, { json: input.format === "json" }))
  }),
)
