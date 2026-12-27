// The TUI's `/bundle` screen (tui/src/kete/bundles.tsx) over ./bundle-flow.ts: the same flow as `kete bundle`,
// for the person's own config, with the TUI's dialog in place of the terminal. Never `--yes`.

export * as KeteBundleTui from "./bundle-tui"

import type { TuiInput } from "@opencode/tui"
import { KeteBundleFlow } from "./bundle-flow"

type Bundles = NonNullable<TuiInput["app"]["bundles"]>
type BundleAction = Parameters<Bundles["run"]>[0]
type BundleIO = Parameters<Bundles["run"]>[1]

const user = { project: false, yes: false }

export function make(base: () => KeteBundleFlow.Deps): Bundles {
  const withIO = (io: BundleIO): KeteBundleFlow.Deps => ({ ...base(), interactive: true, out: io.out, err: io.out, confirm: io.confirm })
  const run = (action: BundleAction, deps: KeteBundleFlow.Deps) => {
    switch (action.type) {
      case "install":
        return KeteBundleFlow.install(deps, `${action.bundle}@${action.marketplace}`, { ...user, skipExisting: false })
      case "update":
        return KeteBundleFlow.update(deps, action.bundle, user)
      case "remove":
        return KeteBundleFlow.remove(deps, action.bundle, user)
      case "marketplace-add":
        return KeteBundleFlow.marketplaceAdd(deps, { source: action.source })
      case "marketplace-remove":
        return KeteBundleFlow.marketplaceRemove(deps, action.marketplace)
    }
  }
  return {
    overview: () => KeteBundleFlow.overview(base()),
    browse: (marketplace) => KeteBundleFlow.browse(base(), marketplace),
    run: async (action, io) => void (await run(action, withIO(io))),
  }
}
