# Spec: managed settings (parity E3)

- Task: `docs/tasks/2026-12-27-managed-settings` · Size: M · Created: 2026-12-27
- Status: agreed (`docs/parity-plan.md` pre-approves specs that follow the recommended options; the maintainer
  pre-approved the recommendations again on 2026-12-27)

## Goal
An administrator sets rules on a machine that its users can't override, without a platform account or a network.

## Scope
- Upstream already loads a system directory and a macOS profile with the right precedence. Use Kete's own locations.
- A managed file that exists but can't be used stops the start instead of being skipped.
- Offline mode, update checks and `kete doctor` know about the file.

## Out of scope
- Checking the file's owner or signature.
- A remote source: organization policy covers it.
- Showing in the settings UI which settings are managed.

## Acceptance criteria
- [x] AC1: managed policies and settings win over user and project config.
- [x] AC2: an unreadable, malformed or partly invalid file, or profile, stops the start and names the file.
- [x] AC3: a file broken while running leaves the loaded settings in force.
- [x] AC4: `kete.offline` and `update` in the file apply at start, and a user's config can't turn them off.
- [x] AC5: a required sandbox can't be turned off by the user's config or `KETE_SANDBOX`.
- [x] AC6: `upgrade`, `--version` and `--help` work with a broken file.

## Risks and constraints
- A bad rollout stops Kete Code on every machine. That is the point of failing closed; the guide says to try one first.
- `/etc/opencode` and `ai.opencode.managed` are no longer read. They were never documented for Kete.
