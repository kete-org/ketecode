# Spec: Video and speech generation tools

- Task: `docs/tasks/2026-12-16-media-video-speech` · Size: L · Created: 2026-12-16
- Status: draft (depends on `2026-12-16-media-budget`) <!-- draft → approved → built → closed -->

## Goal
The agent can generate a short video or a speech audio file when the user asks, with the same
model choice, permissions, background-job handling and budget accounting the image tool has.

## Why (found 2026-12-16)
`packages/ai` already has video (google, xai, runway) and speech (openai, google, elevenlabs, cartesia,
deepgram) clients, exported only from `@opencode/ai/experimental`. Nothing in `packages/core` calls them
(checked twice). Missing: catalogue types, provider entry points, resolver, tool, permission, output
handling, job recovery, budget.

Prices (catalogue checked 2026-12-25): video per second or per token, sometimes with input seconds and images
charged too, and overrides by resolution or input video; speech per million input characters, per token, or per
second of audio. About 30 models have no price. Providers report seconds, characters, tokens, credits or compute.

## Scope
- Two Kete-owned tools, mirroring `experimental_image_generate`: `kete_video_generate`,
  `kete_speech_generate` (`packages/core/src/kete/media/`). Each:
  - is offered only while a model of its kind is available;
  - asks permission with `providerID/modelID` as the resource, plus `edit` for an explicit target path;
  - runs as a background job with a timeout (video: provider polling, up to 30 min), posts a completion
    notice, writes `mp4`/`webm`/`mp3`/`wav` with the real extension (temp dir by default, like images);
  - counts its cost through the media-budget path, including its holds for running jobs and its rule to record
    cost before saving; unknown price → refused in unattended runs.
- Extends the media-budget cost function with these units, same order (reported USD, reported usage × price,
  output measured × price, else unknown):
  - video: output seconds (reported, else the requested duration) × per-second price, plus priced inputs; or tokens;
  - speech: input characters × price ÷ 1,000,000; or tokens; or seconds of audio;
  - credits and compute seconds: unknown, because the catalogue has no USD rate for them.
  The estimate held before a job uses the requested duration or the text length. With no duration given, use the
  model's longest; if that isn't known either, treat it as "no estimate" (one job at a time under a budget).
- Catalogue: accept `video` and `speech` model types from models.dev and the matching provider entry
  points for the providers `packages/ai` already implements.
- Config: `kete.media.video` / `kete.media.speech` `{ model?, enabled? }` (not `experimental.*`, which is upstream's).
- Speech input text is capped (e.g. 20 000 characters) and validated; video prompts and reference images
  follow the image tool's limits.
- Docs: a "Media generation" page; module card for the new folder.

## Out of scope
- Transcription (speech-to-text), music generation, HyperFrames HTML→MP4 rendering.
- Gateway routes for runway/elevenlabs/cartesia/deepgram (platform; BYOK only until the gateway lists them).
- Any UI beyond the existing tool-call and file rendering.

## Acceptance criteria
- [ ] AC1: with no video/speech model configured, neither tool is offered.
- [ ] AC2: with one, the tool asks permission and a denial stops it before any provider call.
- [ ] AC3: a successful job writes the file with the right extension and posts a completion notice
  (fake provider client in tests; no real network).
- [ ] AC4: a job that fails before the provider returns media posts a failure notice and adds no cost; one that
  fails while saving adds its cost once; a cancelled or timed-out one follows the media-budget rule.
- [ ] AC5: cost is added to the session; budget pause-and-ask fires before a job when the budget is reached.
- [ ] AC6: an over-long speech input is rejected with a clear error.
- [ ] AC7: unattended runs refuse both tools unless the policy allows them and the model has a known price.
- [ ] AC8: cost tests cover each unit: video per second (with a resolution override and a priced input), video per
  token, speech per million characters, per token and per audio second, and credits → unknown.

## Risks and constraints
- Upstream touch points kept small: models-dev type filter, `Model.Type`, the plugin registry line,
  the job-recovery kind; each marked `kete_change` and recorded in `docs/upstream-patches.md`.
- Paid APIs: tests use fakes only. Config schema change → regenerate protocol and client.
- Generated media may hold personal likeness or voice: the tool description tells the agent to generate
  only on request (same wording rule as the image tool).
