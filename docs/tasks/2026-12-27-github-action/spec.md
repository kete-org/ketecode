# Spec: GitHub Action (parity D1)

- Task: `docs/tasks/2026-12-27-github-action` · Size: M · Created: 2026-12-27
- Status: agreed (approved wave 2 of `docs/parity-plan.md`, which pre-approves specs that follow the recommended
  options; the maintainer pre-approved the recommendations again on 2026-12-27)

## Goal
Run Kete Code in a GitHub Actions workflow to review a pull request, fix a failing build or write release notes,
with a budget, a time limit and a clear outcome, on any model.

## Scope
- `packages/kete-github-action/`: a composite action that maps its inputs to the settings of the published
  Harness step image (`packages/kete-harness-plugin`, `run` mode) and runs it with Docker. No second agent
  wrapper: budget, unattended policy, key files, redaction and new-branch pushes stay in the image.
- What GitHub needs on top: outputs, the job summary, one updated pull request comment (`comment`), a pull
  request for the pushed branch (`open_pr`).
- Tests with stub `docker` and `gh`, and a real run of the action in `kete-harness-plugin.yml`.

## Out of scope
- Cloud jobs and `@kete` mentions: the platform's GitHub App already does both.
- A Marketplace listing, which needs its own repository with `action.yml` at the root.
- macOS and Windows runners (the image is Linux).

## Acceptance criteria
- [ ] AC1: `uses: kete-org/ketecode/packages/kete-github-action@kete-vX.Y.Z` runs that release's image; any other
  ref needs `image`, and says so.
- [ ] AC2: no secret is in a command line, and inputs never reach a shell as code.
- [ ] AC3: refused before the agent starts: `pull_request_target`, a checkout that left its token in
  `.git/config`, a runner without Docker.
- [ ] AC4: the step's exit code is kept; outputs are set and the summary shown on failure too.
- [ ] AC5: `comment` creates one comment and updates it on the next run; `open_pr` opens a pull request only when a
  branch was pushed.
- [ ] AC6: text from the run can't issue workflow commands.
- [ ] AC7: the real action completes a fix-build run against the fake model in CI.

## Risks and constraints
- Security: the job's token and model keys. The token is passed only when a push was asked for, and the image
  keeps it from the agent. The README tells users not to run untrusted code with build commands allowed.
- Contract: input and output names are stable once released.
