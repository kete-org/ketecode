# Spec: Count image-generation spend in budgets

- Task: `docs/tasks/2026-12-16-media-budget` · Size: L · Created: 2026-12-16
- Status: draft <!-- draft → approved → built → closed -->

## Goal
Money spent on image generation counts toward the session budget (`kete.budget.session`) and the
unattended-run budget, the same as text-model spend. Today it is invisible to both.

## Why (found 2026-12-16)
- `experimental_image_generate` (upstream, `packages/core/src/tool/plugin/image-generate.ts`) is on by
  default whenever an image model exists, runs as a background `Job`, and never touches session cost.
- `Generate.image` returns tokens only (`packages/core/src/generate.ts:178-183`); the decision path
  returns `cost` (`:206-209`).
- The model catalogue drops per-image prices (`packages/core/src/models-dev.ts:306`, comment says so).
- Prices come in several units (catalogue checked 2026-12-25): per image, per token (split by text and image,
  input and output, e.g. `gpt-image-*`) and per megapixel, some with per-resolution overrides; about 50 image
  models have none. `SourceCost` (`models-dev.ts:40`) decodes only the `text` part. Providers report usage as
  tokens, credits or compute seconds (`MediaUsage`, `packages/ai/src/schema/events.ts`), and `Generate.image`
  keeps only tokens.
- Jobs run in the background, so several can start before any of them records its cost.
- `KeteBudget` (`kete/budget.ts:44`) and `KeteUnattended` (`kete/unattended.ts:81-87`) read only
  `session.cost`. Unattended runs deny the tool unless the policy allows it (fail-closed), but a policy that
  allows it gets untracked spend.

## Scope
- Keep each image model's prices with their units (image, token by modality, megapixel) in a new optional
  model field, instead of zero. A unit this version doesn't know makes the price unknown, never zero.
- Work out a job's cost in one Kete-owned function, first match wins:
  1. the USD cost the provider reported (a reported 0 is a real 0);
  2. reported tokens × token prices per modality. If the provider doesn't split tokens by modality, use the
     highest matching price;
  3. images returned × per-image price, or megapixels returned × per-megapixel price;
  4. otherwise **unknown**: credits and compute seconds have no USD price in the catalogue.
  Where a price has overrides (resolution, region) and the one that applies isn't known, use the highest.
- An unknown cost is never recorded as zero silently: the completion notice says the cost is not counted.
- Record the cost once per job, as soon as the provider responds and **before** saving the file, through the
  existing `session.usage.recorded` event (new source `media`). A job whose file can't be saved was still billed.
- Check the session budget before starting a paid image job, with the existing pause-and-ask (`KeteBudget`).
- Hold the estimate of every running job against the budget, across the session and its subagents for an
  unattended run, so parallel jobs can't each pass the same check. The hold is replaced by the real cost at the end.
  When no estimate is possible up front (token prices), only one such job runs at a time while a budget is
  set; a second is refused with a message to retry after the first. Overshoot is then at most one job, the same
  as a text step today. Sessions with no budget keep running jobs in parallel.
- A job cancelled or timed out after the request was sent adds no session cost, its notice says the provider
  may still charge, and in an unattended run its hold stays counted.
- Unattended runs: an image model with **no known price** is refused (fail-closed), the same rule the
  required budget follows (ADR 0008); a known price is counted like text spend.
- Gateway (`kete/…`) image models: use the price the platform lists for them when present; when none is
  listed, treat the price as unknown. Do not invent prices.
- Module cards: budget, unattended; docs: the budget section of the docs that cover `kete.budget.session`.

## Out of scope
- Video and speech (next task, `2026-12-16-media-video-speech`), which will reuse this.
- Platform-side metering or the gateway's own price list (control plane).
- Changing the image tool's UX, providers or permissions.

## Acceptance criteria
- [ ] AC1: per-image, per-token and per-megapixel prices survive models.dev parsing with their units; an
  unknown unit gives an unknown price.
- [ ] AC2: the session's `cost` rises by the right amount for each rule above (one test each: reported cost,
  reported 0, tokens split by modality, tokens unsplit, per image, per megapixel).
- [ ] AC3: with a session budget already reached, starting an image job triggers the budget pause-and-ask;
  refusing stops the job before any provider call.
- [ ] AC4: an unattended run whose policy allows image generation is refused for a model with no known price,
  and counted against the run budget for a model with a price.
- [ ] AC5: a job that fails before the provider returns images adds no cost; one that fails while saving the
  file adds its cost exactly once.
- [ ] AC6: existing image-tool tests still pass (`packages/core/test/tool-image-generate.test.ts`).
- [ ] AC7: with $0.10 left and $0.06 images, two jobs started together: the first runs, the second triggers
  the budget check. With a token-priced model the second is refused until the first finishes.
- [ ] AC8: a job whose cost is unknown says so in its notice, and the session cost doesn't change.
- [ ] AC9: a job cancelled after sending keeps its hold in an unattended run and adds no session cost.

## Risks and constraints
- Upstream edits (models-dev.ts cost parsing, generate.ts, the image tool's start and finish paths, the
  `UsageRecorded` source list in `schema/src/session-event.ts`), each with a
  `kete_change` marker and an entry in `docs/upstream-patches.md`; upstream-guard review.
- Money: under-counting is the bug; over-counting on a retry must also not happen (count once per job).
- `session.usage.recorded` is a stored event: the plan must check what an older client or runtime does with the
  new `media` source before choosing it over a Kete-owned event.
- Holds live in memory. After a restart, a job that was running is reported as interrupted and its hold is gone;
  an unattended run doesn't resume that job.
- Model metadata `cost` shape is used by every client; a new field must be optional so old clients and
  generated SDK types keep working (regenerate protocol/client if the exposed schema changes).
