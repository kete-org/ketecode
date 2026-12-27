// The action's script against stub `docker` and `gh` programs that record how they were called.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const script = path.join(import.meta.dir, "../scripts/run.sh")
const modelKey = "sk-ant-test-0123456789"
const token = "ghs_test0123456789"
let dir: string

const file = (name: string) => path.join(dir, name)
const read = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), "utf8") : "")

function program(name: string, body: string) {
  writeFileSync(file(`bin/${name}`), `#!/usr/bin/env bash\n${body}\n`)
  chmodSync(file(`bin/${name}`), 0o755)
}

/** `docker`: records its arguments and environment, writes the step's outputs, exits with STUB_CODE. */
const docker = `
printf '%s\\n' "$@" > "$STUB/docker.args"; env > "$STUB/docker.env"
for a in "$@"; do case "$a" in DRONE_OUTPUT=*) out="\${a#*=}" ;; esac; done
[ -z "\${STUB_OUTCOME:-}" ] && exit "\${STUB_CODE:-0}"
printf 'KETE_OUTCOME=%s\\nKETE_SUMMARY=All good.\\nKETE_BRANCH=%s\\nKETE_JOB_URL=\\n' "$STUB_OUTCOME" "\${STUB_BRANCH:-}" > "$out"
[ "$STUB_OUTCOME" = refused ] || { mkdir -p "$GITHUB_WORKSPACE/kete-output"; echo "## Review body" > "$GITHUB_WORKSPACE/kete-output/summary.md"; }
echo "::set-env name=X::from the run"
exit "\${STUB_CODE:-0}"`

const gh = `
printf '%s\\n' "$*" >> "$STUB/gh.calls"
case "$*" in *--paginate*) echo "\${STUB_PREVIOUS:-}" ;; "pr create"*) echo https://github.com/acme/shop/pull/9 ;; esac`

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "kete-action-test-"))
  for (const name of ["bin", "work", "temp"]) mkdirSync(file(name))
  Bun.spawnSync(["git", "init", "-q", file("work")])
  program("docker", docker)
  program("gh", gh)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

function run(env: Record<string, string> = {}) {
  const out = Bun.spawnSync(["bash", script], {
    env: {
      PATH: `${file("bin")}:${process.env.PATH}`,
      HOME: dir,
      STUB: dir,
      STUB_OUTCOME: "completed",
      RUNNER_TEMP: file("temp"),
      GITHUB_WORKSPACE: file("work"),
      GITHUB_OUTPUT: file("outputs"),
      GITHUB_STEP_SUMMARY: file("summary"),
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_REPOSITORY: "acme/shop",
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_BASE_REF: "main",
      GITHUB_HEAD_REF: "feature/cart",
      GITHUB_REF_NAME: "7/merge",
      GH_TOKEN: token,
      KETE_ACTION_REF: "kete-v0.3.1",
      KETE_IMAGE: "",
      KETE_OPEN_PR: "",
      KETE_COMMENT: "",
      KETE_PR_NUMBER: "7",
      PLUGIN_PRESET: "review",
      PLUGIN_TASK: "",
      PLUGIN_PUSH_BRANCH: "",
      PLUGIN_OUTPUT_DIR: "kete-output",
      PLUGIN_ANTHROPIC_API_KEY: modelKey,
      ...env,
    },
  })
  return { code: out.exitCode, log: out.stdout.toString() + out.stderr.toString() }
}

test("runs the release's image and reports the outcome", () => {
  const out = run()
  expect(out.code).toBe(0)
  expect(read("docker.args")).toContain("ghcr.io/kete-org/kete-harness-plugin:kete-v0.3.1\n")
  expect(read("docker.env")).toContain("DRONE_TARGET_BRANCH=main\n")
  expect(read("outputs")).toBe("outcome=completed\nsummary=All good.\nbranch=\n")
  expect(read("summary")).toBe("## Review body\n")
  expect(existsSync(file("gh.calls"))).toBe(false)
})

test("keeps secrets out of the command line, and the job token out of a run that doesn't push", () => {
  run()
  expect(read("docker.args")).toContain("PLUGIN_ANTHROPIC_API_KEY\n")
  expect(read("docker.args")).not.toContain(modelKey)
  expect(read("docker.args")).not.toContain("DRONE_NETRC_PASSWORD")
  run({ PLUGIN_PUSH_BRANCH: "kete/fix" })
  expect(read("docker.args")).toContain("DRONE_NETRC_PASSWORD\n")
  expect(read("docker.args")).not.toContain(token)
  expect(read("docker.env")).toContain("DRONE_NETRC_MACHINE=github.com\n")
})

test("input text is never run as code", () => {
  run({ PLUGIN_TASK: `"; touch ${file("pwned")}; $(touch ${file("pwned")})` })
  expect(existsSync(file("pwned"))).toBe(false)
})

test.each([
  ["pull_request_target", { GITHUB_EVENT_NAME: "pull_request_target" }, "pull_request_target isn't supported"],
  ["a ref that isn't a release", { KETE_ACTION_REF: "main" }, "pin the action to a release tag"],
  ["open_pr without push_branch", { KETE_OPEN_PR: "true" }, "open_pr needs push_branch"],
  ["open_pr with push_branch off", { KETE_OPEN_PR: "true", PLUGIN_PUSH_BRANCH: "False" }, "open_pr needs push_branch"],
])("refuses %s before starting", (_, env, message) => {
  const out = run(env)
  expect(out.code).toBe(2)
  expect(out.log).toContain(message)
  expect(read("outputs")).toBe("outcome=refused\n")
  expect(existsSync(file("docker.args"))).toBe(false)
})

test("refuses a checkout that kept its token", () => {
  Bun.spawnSync(["git", "-C", file("work"), "config", "http.https://github.com/.extraheader", "AUTHORIZATION: basic x"])
  const out = run()
  expect(out.code).toBe(2)
  expect(out.log).toContain("persist-credentials: false")
  expect(existsSync(file("docker.args"))).toBe(false)
})

test("an image input replaces the release's image", () => {
  expect(run({ KETE_ACTION_REF: "", KETE_IMAGE: "mirror.example/kete@sha256:abc" }).code).toBe(0)
  expect(read("docker.args")).toContain("mirror.example/kete@sha256:abc\n")
})

test("keeps the step's exit code and still reports", () => {
  const out = run({ STUB_OUTCOME: "budget", STUB_CODE: "2" })
  expect(out.code).toBe(2)
  expect(read("outputs")).toContain("outcome=budget\n")
  expect(read("summary")).toContain("Review body")
})

test("a run that never started doesn't show an older run's summary", () => {
  run()
  rmSync(file("summary"))
  const out = run({ STUB_OUTCOME: "", STUB_CODE: "125" })
  expect(out.code).toBe(125)
  expect(read("outputs")).toContain("outcome=error\n")
  expect(read("summary")).not.toContain("Review body")
})

test("what the run prints can't act as a workflow command", () => {
  const { log } = run()
  const stop = /::stop-commands::([0-9a-f]{32})\n/.exec(log)
  expect(stop).not.toBeNull()
  const from = log.indexOf(stop![0])
  const until = log.indexOf(`::${stop![1]}::`, from)
  const injected = log.indexOf("::set-env")
  expect(injected).toBeGreaterThan(from)
  expect(injected).toBeLessThan(until)
})

test("comments once, then updates that comment", () => {
  run({ KETE_COMMENT: "true" })
  expect(read("gh.calls")).toContain("--method POST repos/acme/shop/issues/7/comments")
  rmSync(file("gh.calls"))
  run({ KETE_COMMENT: "true", STUB_PREVIOUS: "42" })
  expect(read("gh.calls")).toContain("--method PATCH repos/acme/shop/issues/comments/42")
  expect(read("gh.calls")).not.toContain("POST")
})

test("comment outside a pull request warns and posts nothing", () => {
  const out = run({ KETE_COMMENT: "true", KETE_PR_NUMBER: "" })
  expect(out.code).toBe(0)
  expect(out.log).toContain("::warning title=Kete Code::comment only works on pull_request events")
  expect(existsSync(file("gh.calls"))).toBe(false)
})

test("open_pr opens a pull request only for a pushed branch", () => {
  run({ KETE_OPEN_PR: "true", PLUGIN_PUSH_BRANCH: "true" })
  expect(existsSync(file("gh.calls"))).toBe(false)
  run({ KETE_OPEN_PR: "true", PLUGIN_PUSH_BRANCH: "true", STUB_BRANCH: "kete/job/1a2b" })
  expect(read("gh.calls")).toContain("pr create --repo acme/shop --head kete/job/1a2b --base feature/cart")
  expect(read("outputs")).toContain("pr_url=https://github.com/acme/shop/pull/9\n")
})

test("leaves nothing in the runner's temporary folder", () => {
  run()
  expect(Bun.spawnSync(["ls", "-A", file("temp")]).stdout.toString()).toBe("")
})
