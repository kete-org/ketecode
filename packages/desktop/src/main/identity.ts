import path from "node:path"
import { KeteDesktop } from "@opencode/util/kete/desktop" // kete_change

export type Channel = "local" | "dev" | "beta" | "prod"

// kete_change start: Kete Code's names and IDs (util/src/kete/desktop.ts)
const appNames: Record<Channel, string> = { local: KeteDesktop.productNames.dev, ...KeteDesktop.productNames }

const appIDs: Record<Channel, string> = { local: KeteDesktop.appIDs.dev, ...KeteDesktop.appIDs }
// kete_change end

// Unpackaged dev runs keep the dev profile directory (`appID`), but use a separate Windows
// AppUserModelID: Electron writes a Start Menu `Electron.lnk` with the active AUMID on the first
// toast, which would otherwise shadow the installed OpenCode Dev shortcut and route its toast
// clicks to bare `electron.exe`.
const LOCAL_APP_USER_MODEL_ID = `${KeteDesktop.appIDs.prod}.local` // kete_change

export function resolveIdentity(channel: Channel, packaged: boolean) {
  return {
    appName: packaged ? appNames[channel] : KeteDesktop.productNames.dev, // kete_change
    appID: packaged ? appIDs[channel] : KeteDesktop.appIDs.dev, // kete_change
    appUserModelID: packaged ? appIDs[channel] : LOCAL_APP_USER_MODEL_ID,
  }
}

export function isCollidingDevShortcut(
  shortcut: { readonly appUserModelId?: string; readonly target: string },
  appUserModelID: string,
  execPath: string,
) {
  if (!shortcut.appUserModelId) return false

  if (shortcut.appUserModelId.toLowerCase() !== appUserModelID.toLowerCase()) return false

  return path.win32.normalize(shortcut.target).toLowerCase() !== path.win32.normalize(execPath).toLowerCase()
}
