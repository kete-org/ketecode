// Side-effect module: imported by the CLI entry point right after ./env-bridge, so offline mode is
// decided (and OPENCODE_OFFLINE, OPENCODE_DISABLE_MODELS_FETCH and OPENCODE_DISABLE_AUTOUPDATE are set)
// before any other module reads the environment. The rules are in ./offline.ts.
import { Global } from "@opencode/util/global"
import { Brand } from "@opencode/util/kete/brand"
import { KeteManagedSettings } from "@opencode/util/kete/managed-settings"
import { readFileSync } from "node:fs"
import path from "node:path"
import { KeteCliOffline } from "./offline"

/** `names` in `directory`. A missing file is undefined; so is one that can't be read, after `unreadable`. */
function read(
  directory: string,
  names: readonly string[],
  unreadable: (file: string, reason: string) => void,
): (string | undefined)[] {
  return names.map((name) => {
    try {
      return readFileSync(path.join(directory, name), "utf8").replace(/^\uFEFF/, "") // as the runtime reads it
    } catch (error) {
      const code = error instanceof Error && "code" in error ? error.code : undefined
      // A file that can't be read (rather than one that doesn't exist) is said out loud: it might be
      // the one that turns offline mode on. The runtime reports it again when it loads the config.
      if (code !== "ENOENT" && code !== "ENOTDIR") unreadable(path.join(directory, name), String(code ?? error))
      return undefined
    }
  })
}

function refuse(file: string, reason: string): never {
  process.stderr.write(`${KeteManagedSettings.message(file, reason)}\n`)
  process.exit(1)
}

// shortcut: assumes Windows runs from C:, and doesn't read an MDM profile. The runtime reads both and enforces them;
// here they only miss the clear message, and offline mode for this process's own model list and update checks.
const managedDirectory = KeteManagedSettings.directory()
const needed = !KeteCliOffline.withoutSettings(process.argv.slice(2))
const managed = read(managedDirectory, Brand.configFiles, (file, reason) => {
  if (needed) refuse(file, `it can't be read (${reason})`)
})

KeteCliOffline.apply(
  process.env,
  process.argv.slice(2),
  // In the order updater.ts's policy read uses.
  () =>
    read(process.env.OPENCODE_CONFIG_DIR ?? Global.Path.config, ["config.json", ...Brand.configFiles], (file, reason) =>
      process.stderr.write(`Warning: couldn't read ${file} to check kete.offline (${reason}).\n`),
    ),
  () => managed,
)

// The runtime refuses these too, but a client then only sees a failed request. After `apply`,
// because the import reads the environment; loaded only on machines that have such a file.
if (needed && managed.some((text) => text !== undefined)) {
  const { KeteManagedSettings: Check } = await import("@opencode/server/kete/managed-settings")
  for (const [index, text] of managed.entries()) {
    const reason = text === undefined ? undefined : Check.problem(text)
    if (reason !== undefined) refuse(path.join(managedDirectory, Brand.configFiles[index]!), reason)
  }
}
