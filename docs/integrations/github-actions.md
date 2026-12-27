# GitHub Actions

Run Kete Code as a step in a GitHub Actions workflow: review a pull request, fix a failing build or write
release notes, on any model, with a spending limit and a time limit. It needs a Linux runner with Docker, such
as `ubuntu-latest`.

If your organization uses Kete cloud, the Kete GitHub App already answers `@kete` in issues and pull requests.
This action is for running Kete Code on your own runners with your own key.

## Review pull requests

```yaml
name: Kete Code review
on: pull_request
permissions:
  contents: read
  pull-requests: write # for the comment
jobs:
  review:
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0 # the review compares with the base branch
          persist-credentials: false # required, see Security
      - uses: kete-org/ketecode/packages/kete-github-action@kete-v0.3.1
        with:
          preset: review
          comment: true
          budget: "1"
          timeout: 15m
          model: anthropic/claude-sonnet-4-5
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Each new push updates the same comment. Pull requests from forks get no secrets from GitHub, so the step fails
there with a message that no model key was given.

## Fix a failing build

```yaml
permissions:
  contents: write
  pull-requests: write
steps:
  - uses: actions/checkout@v4
    with:
      ref: ${{ github.head_ref || github.ref_name }}
      persist-credentials: false
  - run: "{ npm ci && npm test; } 2>&1 | tee build.log"
    shell: bash # stops on a failure inside the pipe
  - if: failure()
    uses: kete-org/ketecode/packages/kete-github-action@kete-v0.3.1
    with:
      preset: fix-build
      log: build.log
      allow: |
        shell:npm ci
        shell:npm test
      push_branch: true
      open_pr: true
      budget: "2"
      model: anthropic/claude-sonnet-4-5
      anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

The fix goes to a **new** branch, never to the branch you're on. To let it open pull requests, turn on
"Allow GitHub Actions to create and approve pull requests" in the repository's Actions settings. GitHub doesn't
start workflows for pull requests opened with the job's own token; pass a GitHub App token as `github_token` if you
want checks on them.

## Release notes

Use `preset: release-notes` with `fetch-depth: 0`. It covers the changes since the latest tag, or since `base`. The
notes are in `kete-output/summary.md`.

## Inputs

| Input | Meaning |
|---|---|
| `preset`, `task` | `review`, `fix-build` or `release-notes`; or your own task. At least one is needed |
| `budget` | **required**: the most the run may spend, in USD |
| `timeout` | the most the run may take (default `30m`) |
| `log` | `fix-build`: the failed step's log |
| `base` | what to compare with (default: the pull request's base branch, or the latest tag) |
| `allow` | commands and permissions the run may use, one `action:resource` per line. Everything else is denied |
| `allow_unsafe` | `true` lets `allow` name `external_directory`, `webfetch` or `websearch` |
| `agent`, `model` | the agent's name; the model as `provider/model` |
| `anthropic_api_key`, `openai_api_key`, `gemini_api_key`, `openrouter_api_key`, `deepseek_api_key` | your provider key |
| `model_url`, `model_api_key` | an OpenAI-compatible endpoint, such as your own model server |
| `kete_api_key`, `gateway_url`, `base_url` | the Kete Model Gateway |
| `push_branch`, `open_pr` | push the result to a new branch (`true` or a name); open a pull request for it |
| `comment` | post the result on the pull request |
| `output_dir` | where `summary.md`, `result.json` and `audit.jsonl` go (default `kete-output`) |
| `github_token` | used for `push_branch`, `open_pr` and `comment` (default: the job's token) |
| `image` | the step image, when the action isn't pinned to a release tag |

Use one kind of model access: a provider key, `model_url` or the gateway.

Outputs: `outcome`, `summary`, `branch` and `pr_url`. The step fails (exit `1`) when the run fails, and is refused
(exit `2`) for bad settings, a permission policy or the budget. Error messages name the step image's settings:
`PLUGIN_BUDGET` is the `budget` input.

## Security

- **Set `persist-credentials: false` on `actions/checkout`.** Older versions leave the job's token in
  `.git/config`, where the agent could read it. The action refuses to start when it finds one.
- **`pull_request_target` is refused.** It would run a stranger's change with your secrets.
- **Commands you allow run code from the repository.** Allow only what the task needs, use a model key with a
  spending limit, and don't allow build or test commands on changes you don't trust.
- **Don't put pull request text in `task` or `allow`** (`${{ github.event.pull_request.title }}`, for example): they
  decide what the agent does.
- **The comment and `summary` are written by a model** that read the change. Treat them as untrusted text, and never
  put the `summary` output directly in a `run:` script.
- Model keys and the job's token are masked in everything the step writes, and are kept out of the agent's
  environment. The rules are in `packages/kete-harness-plugin/README.md`.

To pin by commit instead of tag, also set `image` to the release's
`ghcr.io/kete-org/kete-harness-plugin@sha256:...`, listed in its release notes.
