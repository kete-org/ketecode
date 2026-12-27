// Company networks: the only way out is an HTTP proxy, which may re-sign TLS with a private CA. A real `kete run` against
// a model host that exists only behind the proxy (`.test` never resolves), so a request that skips the proxy can't pass.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import fs from "node:fs/promises"
import net from "node:net"
import os from "node:os"
import path from "node:path"

const host = "model.kete.test"
const cli = path.resolve(import.meta.dir, "../..")
let root: string
let ca: string
let tunnels: { target: string; authorization: string | undefined }[] = []
let requests = 0
let model: Bun.Server<undefined>
let proxy: net.Server
let proxyURL: string

const openssl = (...args: string[]) => {
  const result = spawnSync("openssl", args, { cwd: root, encoding: "utf8" })
  if (result.status !== 0) throw new Error(`openssl ${args[0]}: ${result.stderr || result.error}`)
}

beforeAll(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "kete-proxy-")))
  ca = path.join(root, "ca.pem")
  const key = ["-newkey", "rsa:2048", "-nodes", "-days", "2"]
  openssl("req", "-x509", ...key, "-subj", "/CN=Kete test CA", "-keyout", "ca.key", "-out", "ca.pem")
  openssl("req", ...key.slice(0, 3), "-subj", `/CN=${host}`, "-keyout", "leaf.key", "-out", "leaf.csr")
  await fs.writeFile(path.join(root, "san"), `subjectAltName=DNS:${host}\n`)
  openssl("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-set_serial", "1", "-days", "2", "-extfile", "san", "-out", "leaf.pem")

  model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    tls: { key: Bun.file(path.join(root, "leaf.key")), cert: Bun.file(path.join(root, "leaf.pem")) },
    fetch: () => {
      requests++
      const chunk = (delta: object, finish_reason: string | null) =>
        `data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, delta, finish_reason }] })}\n\n`
      return new Response(`${chunk({ role: "assistant", content: "through the proxy" }, null)}${chunk({}, "stop")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      })
    },
  })
  proxy = net.createServer((client) => {
    client.on("error", () => client.destroy())
    client.once("data", (head) => {
      const text = head.toString("latin1")
      const target = /^CONNECT (\S+) /.exec(text)?.[1] ?? text.split("\r\n")[0]!
      tunnels.push({ target, authorization: /^proxy-authorization: (.*)$/im.exec(text)?.[1] })
      if (target !== `${host}:443`) return client.end("HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n")
      const upstream = net.connect(model.port!, "127.0.0.1", () => {
        client.write("HTTP/1.1 200 Connection established\r\n\r\n")
        client.pipe(upstream).pipe(client)
      })
      upstream.on("error", () => client.destroy())
      client.on("close", () => upstream.destroy())
    })
  })
  await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve))
  proxyURL = `http://user:pass@127.0.0.1:${(proxy.address() as net.AddressInfo).port}`
})

afterAll(async () => {
  await model?.stop(true)
  proxy?.close()
  await fs.rm(root, { recursive: true, force: true })
})

async function run(env: Record<string, string>) {
  tunnels = []
  requests = 0
  const home = await fs.mkdtemp(path.join(root, "home-"))
  const project = path.join(home, "project")
  await fs.mkdir(project)
  const child = Bun.spawn(
    [process.execPath, path.join(cli, "src/index.ts"), "run", "--standalone", "-m", "company/fake", "hello"],
    {
      cwd: project,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        // From source: the CLI's preload, for its server child too.
        BUN_OPTIONS: `--preload=${import.meta.resolve("@opentui/solid/preload").replace("file://", "")}`,
        KETE_DISABLE_MODELS_FETCH: "1",
        KETE_DISABLE_AUTOUPDATE: "1",
        KETE_CONFIG_CONTENT: JSON.stringify({
          providers: {
            company: {
              name: "Company",
              package: "aisdk:@ai-sdk/openai-compatible",
              settings: { baseURL: `https://${host}/v1`, apiKey: "key" },
              models: { fake: { name: "Fake" } },
            },
          },
        }),
        ...env,
      },
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const timer = setTimeout(() => child.kill(), 60_000)
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { code, out, err }
}

const through = { target: `${host}:443`, authorization: `Basic ${btoa("user:pass")}` }

test.each([
  ["HTTPS_PROXY", "NODE_EXTRA_CA_CERTS"],
  ["https_proxy", "SSL_CERT_FILE"],
])("a model request goes through %s and trusts the CA in %s", async (proxyName, caName) => {
  const result = await run({ [proxyName]: proxyURL, [caName]: ca })
  expect(result.out, result.err).toContain("through the proxy")
  expect(result.code).toBe(0)
  expect(tunnels.length).toBeGreaterThan(0)
  expect(tunnels).toEqual(tunnels.map(() => through))
}, 90_000)

test("without the CA nothing is sent, and the error says what to set", async () => {
  const result = await run({ HTTPS_PROXY: proxyURL })
  expect(result.code, result.err).toBe(1)
  expect(requests).toBe(0)
  expect(tunnels).toContainEqual(through)
  expect(result.out + result.err).toContain("NODE_EXTRA_CA_CERTS")
  expect(result.out + result.err).not.toContain("retrying")
}, 90_000)
