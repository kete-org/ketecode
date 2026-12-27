// Where an administrator puts settings users can't override (docs/managed-settings.md). Users can't write there, and
// no environment variable moves it.

export * as KeteManagedSettings from "./managed-settings.js"

import path from "path"
import { Brand } from "./brand.js"

/** The macOS preference domain a device management (MDM) profile sets. */
export const preferenceDomain = "ai.ketecode.managed"

export const message = (file: string, reason: string) =>
  `Your administrator's settings can't be used, so Kete Code won't run without them. ${file}: ${reason}. Ask your administrator to fix the file.`

/** `systemRoot`: the root of the drive Windows runs from, found without the environment. */
export function directory(platform: NodeJS.Platform = process.platform, systemRoot = "C:\\") {
  if (platform === "darwin") return `/Library/Application Support/${Brand.appDirectory}`
  // Not ProgramData: ordinary users can create folders there, so one could plant settings and plugins for the others.
  if (platform === "win32") return path.win32.join(systemRoot, "Program Files", Brand.appDirectory)
  return `/etc/${Brand.appDirectory}`
}
