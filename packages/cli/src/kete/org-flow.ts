// `kete org list` and `kete org switch` over injected I/O (docs/platform/organizations-v1.md). A key belongs
// to one organization, so switching is a sign-in to the other one: `AccountFlow.login` saves the new key
// before it revokes the old one, and a failed or denied switch leaves the current sign-in as it was.

export * as OrgFlow from "./org-flow"

import { Brand } from "@opencode/util/kete/brand"
import { KeteAccount } from "@opencode/util/kete/account"
import { printable } from "@opencode/util/kete/share"
import { AccountFlow } from "./account-flow"
import { CliLogin } from "./cli-login"

const signedOut = `Not signed in. Run \`${Brand.cliName} login\` to sign in to your ${Brand.displayName} account.`

async function current(io: AccountFlow.IO) {
  const account = await KeteAccount.read(io.account)
  if (!account) return undefined
  const key = await KeteAccount.key(io.account, account)
  if (key === undefined) throw new CliLogin.LoginError(`This device's key is missing. Run \`${Brand.cliName} login\` again.`)
  return { platform: account.platform_url, organizations: await CliLogin.organizations({ platform: account.platform_url, key, fetch: io.fetch }) }
}

export async function list(io: AccountFlow.IO, options: { json: boolean }) {
  const found = await current(io)
  if (options.json)
    return io.print(JSON.stringify(found ? { signed_in: true, organizations: found.organizations } : { signed_in: false }))
  if (!found) return io.print(signedOut)
  for (const item of found.organizations)
    io.print(`${item.current ? "*" : " "} ${printable(item.name)} (${item.personal ? "personal" : printable(item.role)}) ${printable(item.id)}`)
}

export async function change(
  io: AccountFlow.IO,
  wanted: string,
  input: { port?: number; open?: (url: string) => Promise<void>; timeout?: number; ssh: boolean },
) {
  const found = await current(io)
  if (!found) throw new CliLogin.LoginError(signedOut)
  const name = wanted.trim().toLowerCase()
  const byID = found.organizations.filter((item) => item.id.toLowerCase() === name)
  const matches = byID.length > 0 ? byID : found.organizations.filter((item) => printable(item.name).trim().toLowerCase() === name)
  const [target] = matches
  if (!target)
    throw new CliLogin.LoginError(`You don't belong to an organization called ${printable(wanted)}. Run \`${Brand.cliName} org list\` to see yours.`)
  if (matches.length > 1)
    throw new CliLogin.LoginError(`${matches.length} of your organizations are called ${printable(target.name)}. Use an id from \`${Brand.cliName} org list\`.`)
  if (target.current) return io.print(`You are already signed in to ${printable(target.name)}.`)
  await AccountFlow.login(io, { ...input, platformURL: found.platform, organization: target })
}
