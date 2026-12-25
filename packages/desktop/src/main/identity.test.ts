import { expect, test } from "bun:test"
import { isCollidingDevShortcut, resolveIdentity } from "./identity"

test.each([
  {
    channel: "dev",
    packaged: true,
    appName: "Kete Code Dev", // kete_change
    appID: "ai.ketecode.desktop.dev", // kete_change
    appUserModelID: "ai.ketecode.desktop.dev", // kete_change
  },
  {
    channel: "beta",
    packaged: true,
    appName: "Kete Code Beta", // kete_change
    appID: "ai.ketecode.desktop.beta", // kete_change
    appUserModelID: "ai.ketecode.desktop.beta", // kete_change
  },
  {
    channel: "prod",
    packaged: true,
    appName: "Kete Code", // kete_change
    appID: "ai.ketecode.desktop", // kete_change
    appUserModelID: "ai.ketecode.desktop", // kete_change
  },
  {
    channel: "local",
    packaged: false,
    appName: "Kete Code Dev", // kete_change
    appID: "ai.ketecode.desktop.dev", // kete_change
    appUserModelID: "ai.ketecode.desktop.local", // kete_change
  },
  {
    channel: "dev",
    packaged: false,
    appName: "Kete Code Dev", // kete_change
    appID: "ai.ketecode.desktop.dev", // kete_change
    appUserModelID: "ai.ketecode.desktop.local", // kete_change
  },
] as const)(
  "identity for $channel (packaged=$packaged) isolates unpackaged AUMID from installed channels",
  ({ channel, packaged, appName, appID, appUserModelID }) => {
    expect(resolveIdentity(channel, packaged)).toEqual({ appName, appID, appUserModelID })
  },
)

const installedExe = "C:\\Users\\user\\AppData\\Local\\Programs\\ai.ketecode.desktop.dev\\Kete Code Dev.exe" // kete_change

const devElectron = "D:\\repo\\node_modules\\electron\\dist\\electron.exe"

test.each([
  {
    name: "unpackaged Electron.lnk claiming the installed dev AUMID",
    shortcut: { appUserModelId: "ai.ketecode.desktop.dev", target: devElectron }, // kete_change
    expected: true,
  },
  {
    name: "case-insensitive AUMID match",
    shortcut: { appUserModelId: "AI.KeteCode.Desktop.Dev", target: devElectron }, // kete_change
    expected: true,
  },
  {
    name: "unpackaged Electron.lnk with the isolated local AUMID",
    shortcut: { appUserModelId: "ai.ketecode.desktop.local", target: devElectron }, // kete_change
    expected: false,
  },
  {
    name: "unrelated app shortcut",
    shortcut: { appUserModelId: "com.example.other", target: devElectron },
    expected: false,
  },
  {
    name: "shortcut without an AUMID",
    shortcut: { target: devElectron },
    expected: false,
  },
  {
    name: "shortcut targeting the installed executable itself",
    shortcut: { appUserModelId: "ai.ketecode.desktop.dev", target: installedExe.toLowerCase() }, // kete_change
    expected: false,
  },
])("isCollidingDevShortcut returns $expected for $name", ({ shortcut, expected }) => {
  expect(isCollidingDevShortcut(shortcut, "ai.ketecode.desktop.dev", installedExe)).toBe(expected) // kete_change
})
