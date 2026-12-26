# Spec: HTML preview with device frames and zoom

- Task: `docs/tasks/2026-12-16-html-preview-frames` · Size: L · Created: 2026-12-16
- Status: draft <!-- draft → approved → built → closed -->

## Goal
When the agent builds a web page, the user sees it live at phone, tablet and desktop widths, zooms in or out,
and the preview follows every file write, in both the desktop and the web app.

## What exists (found 2026-12-16)
- The file tab already previews HTML in a sandboxed blob iframe (`gui-plugins/src/file/artifact-view.tsx:191,
  624-641`; `sandbox="allow-scripts allow-popups allow-forms allow-modals"`, no same-origin) with a
  Preview/Source toggle, and reloads on `filesystem.changed` (`app/src/workspaces/files/model.tsx:308-315`).
- The desktop browser pane opens in-workspace `file://` pages (relative assets load) and has zoom, but
  no viewport emulation and no reload on file change. Desktop only.
- Missing everywhere: device widths, zoom on the HTML iframe. The blob preview can't load relative
  `./style.css`, so multi-file pages render unstyled.

## Scope (recommended option: Kete GUI plugin, works on web and desktop)
- A new built-in window plugin `gui-plugins/src/kete/preview/`: a side panel showing a workspace HTML file
  inside a width box (Phone 390, Tablet 820, Desktop = panel width, plus custom width) with fit/zoom
  (reusing `PreviewControls` from `packages/ui`), and a Reload button.
- Opened from an HTML file tab ("Open in device preview") and remembers the last width per session.
- Content comes from the existing file model, so agent writes refresh it automatically.
- Isolation: two nested `srcdoc` iframes, so the page can't remove or navigate around the policy.
  - The outer frame is a fixed Kete document holding only the CSP and the inner frame. The page goes in the
    inner frame, which inherits the outer CSP.
  - Both use `sandbox="allow-scripts"` only (no `allow-same-origin`, `allow-popups`, `allow-forms`,
    `allow-modals` or `allow-top-navigation`) and `referrerpolicy=no-referrer`.
  - CSP: `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;
    font-src data:; media-src data:; frame-src 'none'; form-action 'none'; base-uri 'none'`. Blocking only
    `connect-src` and forms is not enough: an image, stylesheet or script URL can carry data out too.
  - The outer `frame-src 'none'` also stops the page navigating itself to a remote URL
    (`location = "https://…?data"`), which its own CSP can't do.
- Remote resources (CDN scripts, web fonts, remote images) are blocked by design. The panel shows how many
  references it found and points to the browser pane on desktop. There is no "allow network" switch.
- Multi-file pages: inline the page's relative CSS, JS and images from the same workspace folder
  before rendering (read through the file API, so only files the user's session can already read;
  paths outside the page's folder tree, `..` escapes and absolute paths are ignored).
- Registration: one `kete_change` line each in `gui-plugins/src/renderer.ts` and `src/main.ts`.

## Out of scope
- Following links to other pages, and ES modules that import other files: only classic scripts are inlined.
- Real device emulation (user agent, touch, DPR) in the native pane: desktop only, edits upstream
  `chromium.ts`; a possible follow-up.
- Replacing the file tab's own HTML viewer (would edit upstream `artifact-view.tsx`).
- Visual editing, comments (separate task), export (separate task).

## Acceptance criteria
- [ ] AC1: opening an HTML file in device preview renders it at Phone, Tablet and Desktop widths; the
  choice persists for the session.
- [ ] AC2: zoom in/out/fit changes the scale without changing the page's layout width.
- [ ] AC3: when the file (or an inlined asset) changes on disk, the preview re-renders within one watcher event.
- [ ] AC4: a page with `<link href="./style.css">` and `<script src="./app.js">` in the same folder renders
  styled and runs; a reference to `../../secret.txt` or an absolute path is not loaded.
- [ ] AC5: in a real browser test with a local listener standing in for the remote host, the listener gets **no**
  request from a page that tries each of: `fetch`, XHR, `sendBeacon`, WebSocket, `new Image().src`, a CSS
  `url()`, a remote `<script>`, `<link>` (stylesheet, prefetch, preconnect) and `<iframe>`, a form submit,
  `location =`, a clicked link, `<meta http-equiv="refresh">` and `window.open`.
- [ ] AC5b: the page has an opaque origin, can't reach the parent app, and a page that deletes or adds `<meta>`
  CSP tags still can't send any request.
- [ ] AC5c: a page with a CDN script renders without it and the panel reports the blocked reference.
- [ ] AC6: works in the web app and the desktop app (component test + desktop smoke).

## Risks and constraints
- Security: agent-written HTML is untrusted. The nested-frame design must be proven first: the
  plan's first step is a small spike running the AC5 cases in Chromium, Firefox and WebKit. If any case gets
  through, stop and revise this spec. WebRTC and DNS lookups are not reliably covered by CSP; the spike records what
  each browser does, and any remaining leak is documented or disabled, not ignored. Note: the existing file-tab preview still allows popups
  and network; report it as a separate finding, don't change it here.
- Two upstream registry lines; recorded in `docs/upstream-patches.md`.
- Accessibility: width buttons are a labelled radio group; zoom has keyboard shortcuts.
