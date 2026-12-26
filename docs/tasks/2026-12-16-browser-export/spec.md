# Spec: Export a page to PDF and PNG

- Task: `docs/tasks/2026-12-16-browser-export` · Size: L · Created: 2026-12-16
- Status: draft <!-- draft → approved → built → closed -->

## Goal
The user can save the page open in the desktop browser pane as a PDF or a PNG with one click, and the
agent can produce a PDF of a page the same way it already takes screenshots.

## What exists (found 2026-12-16)
- Agent screenshots: `screenshot` action (`plugin-browser/src/rpc.ts:316-328`, `gui-plugins/src/browser/
  chromium.ts:968-1022`, CDP `Page.captureScreenshot`) saved to a temp dir and transferred (5 MiB cap,
  `plugin-browser/src/files.ts:64`).
- PDF: nothing anywhere (no `printToPDF`). User UI: no screenshot/print/export buttons in the pane.
- `system.save` writes only UTF-8 strings, so it can't save PNG/PDF bytes.
- The Playwright MCP preset is started without its PDF capability, and can't open `file://` pages.

## Scope
- Agent: a `pdf` browser action next to `screenshot` (options: page size A4/Letter, landscape,
  print background), implemented with Chromium's print-to-PDF on the pane's page, saved and transferred
  through the same temp-file path and 5 MiB cap. The action returns the server-local path, as `screenshot`
  does. To put it in the workspace the agent copies that file with a shell command under the normal shell
  permissions: the write tool takes text only, so it can't write a PDF.
- User: two toolbar buttons in the pane, "Save as PDF" and "Save as PNG (full page)", opening the native
  save dialog in the pane's main process, writing the bytes where the user chose. These bytes never cross the
  transfer, so the 5 MiB cap doesn't apply. The PNG keeps the 16-megapixel capture limit; over it, the user is
  told the page is too long and offered PDF. The file is written to a temporary name and then renamed.
- An agent PDF over the transfer cap fails with a clear message (no silent truncation).
- Desktop only (the pane is desktop only).

## Out of scope
- Export from the web app; PPTX, ZIP, inlined-HTML export (later tasks).
- Changing the Playwright preset (possible one-line follow-up after checking its pinned version's flag).

## Acceptance criteria
- [ ] AC1: the agent's `pdf` action on an open page returns a saved PDF file whose bytes start with `%PDF-`.
- [ ] AC2: options (A4/Letter, landscape, background) reach the print call (unit test with a fake contents).
- [ ] AC3: "Save as PDF" and "Save as PNG" write a valid file to the path picked in the save dialog;
  cancelling the dialog writes nothing.
- [ ] AC4: an agent PDF over 5 MiB returns an error naming the cap; nothing partial is written.
- [ ] AC4b: a user-saved PDF over 5 MiB is written in full; a PNG over 16 megapixels shows the message and
  writes nothing; a write that fails (disk full, no permission) shows an error and leaves no partial file.
- [ ] AC5: the action is refused when the pane has no page or the tab is hidden, like `screenshot`.

- [ ] AC6: the path the agent gets back can be copied into the workspace with the shell tool, byte for byte.

## Risks and constraints
- The temp file is outside the workspace, so the copy can trigger the external-directory or sandbox check. The
  plan confirms what the user is asked, and that nothing is loosened to avoid it.
- Upstream edits in the browser plugin (`rpc.ts` action union, `chromium.ts` case, `panel.tsx` buttons,
  `main.ts` save handler) — they follow the plugin's own pattern; each marked `kete_change`, recorded in
  `docs/upstream-patches.md`, and offered upstream as a candidate PR later.
- Print-to-PDF on a hidden view may need the tab shown first; the plan checks this before coding.
- The save dialog's path is chosen by the user, so it is outside workspace trust by design (same as
  the existing `system.save`).
