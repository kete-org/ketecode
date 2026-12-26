# Spec: Page comments with status

- Task: `docs/tasks/2026-12-16-comment-status` · Size: L · Created: 2026-12-16
- Status: draft <!-- draft → approved → built → closed -->

## Goal
A user leaves several comments on a page in the browser pane, on single elements or on the whole page, sends them, and then sees each
one's status: open → sent → resolved (or dismissed). The agent marks each comment resolved when it has
handled it, so nothing the user asked for gets silently dropped.

## What exists (found 2026-12-16)
- Upstream picks an element and attaches a comment to the composer as a chip
  (`gui-plugins/src/browser/panel.tsx:277-305`, `comment.ts:28-45`); many can queue; they go into the
  prompt text and `metadata.comments` (`app/src/composer/request.ts:86-106,163-168`).
- Whole-page comments take a second path: `submitNote` → `pageNote` (`panel.tsx:322-337`, `comment.ts:48`).
- After sending: chips are removed (`submit.ts:173-175`), `commentID` is stripped, nothing tracks or
  resolves them. GUI plugins can't observe sends. No reusable status model (review comments have none).

## Scope (recommended option: mirror the Kete todo list)
- Server (core, Kete-owned `kete/comments.ts`, schema `@opencode/schema/kete/comments`):
  - a per-session comment list stored like `KeteTodo`; each item: id, kind `element | page`, page URL, element label/selector (element only),
    comment text (≤ 4 KiB), status `sent | resolved | dismissed`, optional resolution note;
  - when a user message arrives whose `metadata.comments` carry a Kete comment id, those comments are
    recorded as `sent` (no client send signal needed);
  - a tool `comment_resolve { id, note? }` for the agent, offered only while the session has `sent`
    comments; it can only mark a comment of its own session;
  - RPC `kete.comments` (list, dismiss) and event `rpc.kete.comments.updated`.
- The comment id travels inside the note (subject/text) so upstream `request.ts` stays unchanged.
- App: a "Comments" dock next to the todo dock: open (still in the composer), sent, resolved, with the
  resolution note; click → reveal the element if the page still has it, else show the URL (a page comment shows its tab, or
  the URL if the tab is closed); Dismiss.
- Two upstream hooks in `panel.tsx`, `submitComment` and `submitNote`, tag the note with a Kete id through one
  shared Kete helper (`kete_change`).
- Agent prompt: the comment line in the message tells the agent to call `comment_resolve` when done.

## Out of scope
- Comments on the device preview (iframe) from the preview task; a follow-up can reuse this list.
- Sharing comments with other people (platform), threads/replies.
- Applying edits automatically without a run.

## Acceptance criteria
- [ ] AC1: three comments picked and sent in one message appear in the dock as `sent`, in order.
- [ ] AC1b: a whole-page comment sent with an element comment appears too, and can be resolved and dismissed
  the same way.
- [ ] AC2: the agent calling `comment_resolve` on one marks it `resolved` with its note; the dock updates live.
- [ ] AC3: `comment_resolve` with an unknown id, or another session's id, fails without changing anything.
- [ ] AC4: Dismiss marks a comment `dismissed`; the agent is no longer offered it.
- [ ] AC5: the list survives an app reload and a server restart.
- [ ] AC6: a sent prompt's text is unchanged except for the comment id (request/submit tests still pass).
- [ ] AC7: clicking a comment whose page navigated shows its URL instead of a stale highlight.

## Risks and constraints
- Comment text is user content sent to the model already; storing it adds no new exposure, but the list
  must be deleted with the session.
- Prompt injection: a page's element text lands in the comment's label; keep it labelled as page content
  in the prompt, as upstream already does.
- The Kete id comes back inside message text, which a page or user could imitate: the server accepts only
  well-formed ids, ignores ones already recorded, and never lets an id reach another session's comment.
- Upstream edit in `panel.tsx` (two hooks) recorded in `docs/upstream-patches.md`. New RPC → regenerate
  protocol and client.
