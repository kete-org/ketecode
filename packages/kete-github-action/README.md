# kete-github-action

Kete Code as a GitHub Actions step. User guide: [`docs/integrations/github-actions.md`](../../docs/integrations/github-actions.md).

A composite action (`action.yml`) that runs `scripts/run.sh`, which starts the published step image
(`packages/kete-harness-plugin`, `run` mode) with the inputs as its `PLUGIN_*` settings. The image does the work:
settings validation, budget, unattended policy, key files, redaction, pushing to a new branch. The script adds what
only GitHub needs: checks on the job, outputs, the job summary, the comment and the pull request.

Rules that must not break:

- Every input reaches the script through the environment, never as text in a `run:` line, and reaches Docker by
  name (`-e NAME`), so no value is in a command line.
- The job's token goes to the image only when a push was asked for.
- `pull_request_target` and a checkout with its token in `.git/config` are refused before the run.
- The run's output is printed between `::stop-commands::` markers.

Tests: `bun test ./test/run.test.ts` (stub `docker` and `gh`); `.github/workflows/kete-harness-plugin.yml` runs the
real action against a fake model.
