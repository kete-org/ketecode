# Spec: SDKs for TypeScript and Python (parity D3)

- Task: `docs/tasks/2026-12-27-sdk` · Size: M · Created: 2026-12-27
- Status: agreed (`docs/parity-plan.md` pre-approves specs that follow the recommended options; the maintainer
  pre-approved the recommendations again on 2026-12-27)

## Goal
Run Kete Code from a script or service in a few lines, with typed events, the outcome and cancellation.

## Scope
- `@ketecode/sdk` (npm, Node 18+ and Bun) and `ketecode` (Python 3.9+): `run(prompt, options)` over the documented
  `kete run --format stream-json` output. No dependencies except, for npm, the `@ketecode/cli` of the same version.
- The npm package ships with releases, next to `@ketecode/cli`.

## Out of scope
- The full HTTP API. `@opencode/client` is generated from it, large, and not a contract we have released.
- Publishing to PyPI: it needs an account and a trusted publisher. Until then `pip` installs it from the repository.
- Answering permission prompts from code: a run follows its permission mode.
- An async Python API.

## Acceptance criteria
- [x] AC1: events arrive while the run is going, and `result()` gives status, text, cost and tokens.
- [x] AC2: the prompt goes through stdin, never the command line, and no shell is involved.
- [x] AC3: stopping early, by leaving the loop or cancelling, interrupts the run and leaves no process.
- [x] AC4: a run that ends without a `result` line raises an error with what `kete` printed.
- [x] AC5: unknown event types and fields pass through.
- [x] AC6: both work against the real CLI.

## Risks and constraints
- Contract: names and options are stable once released.
- Security: permission bypass is never a default, and skipping permissions isn't an option of its own.
