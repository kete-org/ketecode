# Spec: review an edit in the IDE before it is applied (parity F2)

- Task: `docs/tasks/2026-12-27-edit-preview` · Size: M · Created: 2026-12-27
- Status: agreed (`docs/parity-plan.md` pre-approves specs that follow the recommended options; the maintainer
  pre-approved the recommendations again on 2026-12-27)

## Goal
When Kete Code asks before changing files, VS Code (and its forks) and JetBrains IDEs show the proposed change as
the editor's own diff, and the user approves or rejects it there.

## Scope
- The runtime already sends the proposed patches with the permission request, so there is no new API. One change:
  `patch` stops removing the shared indentation from the patches it sends with the request, so an editor can apply them.
- Both editors open the diff when the request arrives, without taking the focus for a single file, and close it when
  the request is answered anywhere (editor, chat, another client). One request at a time; the next one follows.
- **Approve Edit** and **Reject Edit** in the diff. Approve means once, never "always".
- A patch that doesn't fit the file on disk (moved, outside the workspace, another machine, a different folder) shows
  only the changed part, and says so.
- A setting turns the automatic opening off; a command opens the waiting edit.

## Out of scope
- Changing the proposed text before approving it, approving single files or blocks of a request, a rejection message.
- Modes that don't ask: Review Changes and Revert File cover edits after they are made.
- The Marketplace listing for JetBrains, which exists.

## Acceptance criteria
1. The right side is exactly what the edit writes (before formatting), for changed, new and deleted files, CRLF and a
   missing last newline.
2. A patch that doesn't match the file never shows a wrong whole file.
3. Approve and Reject answer only the request whose diff is in front, once, and never one that has just replaced it.
4. A request answered elsewhere closes its diff.
5. An indented `patch` change can be applied to its file by the editor.

## Risks
- Approving something unseen: the buttons are only on the diff, and ignore a click within half a second of it opening.
- The diff editor for several files can't be opened without taking the focus in VS Code.
