# Marketplace skills API contract — v1

Standalone copy of the marketplace skills contract for the `kete-code` repository. The source of
truth is `packages/shared/src/api/v1/marketplace.ts` in `kete-code-platform`; the schema block below
is kept identical to it, and a test there fails if they differ. `SkillDefinition` and
`Requirements` (imported in the block) are the catalog's: `packages/shared/src/catalog.ts`.
`SkillFileEntry` is `{ path, size_bytes, sha256, executable }` (`sync-v1.md`).

## Routes

All three take `Authorization: Bearer <kete key>`: a user's key (the one `kete login` stores). A
cloud job's key gets `403 forbidden`. Every response carries `x-kete-request-id` and
`Cache-Control: no-store`. The routes answer `404 not_found` (before authentication) on a
deployment where the `marketplace` area is off.

| Route | Success |
|---|---|
| `GET /api/v1/marketplace/skills?q=&category=&cursor=&limit=` | `200` `MarketplaceSearchResponse` |
| `GET /api/v1/marketplace/skills/{slug}` | `200` `MarketplaceSkillResponse` |
| `GET /api/v1/marketplace/skills/{slug}/versions/{version}/files` | `200` `MarketplaceSkillFilesResponse`, or `304` |

- **Visible skills:** published and deprecated skills (never drafts, never other catalog types).
  `installed` is the key's organization's install, never another organization's.
- **Search:** `q` matches the slug, name, summary or a tag, case-insensitively and literally (`%` and
  `_` are ordinary characters). Results are ordered by slug; pass `next_cursor` as `cursor` for the
  next page. `limit` is 1–50 (default 20).
- **Files:** `policy` (also on the other two responses) is the organization's enforced install
  policy for the skill. For anything but `allowed`, the files route answers `403 marketplace_blocked`
  (no file is served). The runtime installs `definition.instructions` as `SKILL.md`, writes `files`
  next to it, and may recompute `content_hash` with `catalogContentHash`.
- **ETag:** `"<content_hash>"`. `If-None-Match` with it answers `304` with no body and no audit row.
- **Audit:** each `200` from the files route is audited in the organization's activity log as
  `marketplace.skill_downloaded` (the member, the slug and the version), at most once per member,
  version and UTC day.
- **Rate limit:** 120 requests per key per minute across the three routes; over it,
  `429 rate_limited` with `Retry-After`.

| Status | Code | When |
|---|---|---|
| `400` | `invalid_request` | the query fails the schema (search) |
| `401` | `invalid_key` | missing, malformed, unknown, revoked or expired key |
| `403` | `forbidden` | a job key |
| `403` | `marketplace_blocked` | the organization's policy denies the skill or requires approval for it (files) |
| `404` | `not_found` | no such visible skill or version, or the area is off |
| `429` | `rate_limited` | over the rate limit |
| `500` / `503` | `internal` / `unavailable` | retry later |

Compatibility: v1 only gains optional fields. Ignore unknown fields.

## Schemas (Zod)

```ts
import { z } from 'zod'
import { Requirements, SkillDefinition } from '../../catalog'
import { SkillFileEntry } from './sync'

/**
 * Marketplace skills for the runtime — GET /api/v1/marketplace/skills, .../skills/{slug} and
 * .../skills/{slug}/versions/{version}/files.
 *
 * Authenticated with a user's Kete API key (a job key gets 403). Search and item are read-only
 * catalog views with the organization's install state; the files response is what the runtime
 * writes to disk, and each call is audited. Standalone copy for the kete-code repo:
 * docs/contracts/marketplace-v1.md.
 */

/** Requests per key per window; over it, 429 with `Retry-After`. */
export const MARKETPLACE_RATE_LIMIT = { limit: 120, windowSeconds: 60 } as const

/** What the organization's policies say about installing it. `denied` and `requires_approval` block the files. */
export const MarketplacePolicy = z.enum(['allowed', 'requires_approval', 'denied'])
export type MarketplacePolicy = z.infer<typeof MarketplacePolicy>

const Slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(60)
const Semver = z.string().regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/)

/** GET /api/v1/marketplace/skills?q=&category=&cursor=&limit= (`q` matches slug, name, summary and tags, literally). */
export const MarketplaceSearchQuery = z.object({
  q: z.string().max(100).optional(),
  category: z.string().max(40).optional(),
  /** The previous page's `next_cursor`. */
  cursor: Slug.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
})
export type MarketplaceSearchQuery = z.infer<typeof MarketplaceSearchQuery>

export const MarketplaceSkillSummary = z.object({
  slug: Slug,
  name: z.string().min(1).max(80),
  summary: z.string().max(200),
  category: z.string().max(40),
  tags: z.array(z.string()).max(10),
  latest_version: Semver,
  deprecated: z.boolean(),
  deprecation_note: z.string().max(500).nullable(),
  /** The organization's install; `null` when it hasn't installed the skill. */
  installed: z.object({ version: Semver, enabled: z.boolean() }).nullable(),
  policy: MarketplacePolicy,
})
export type MarketplaceSkillSummary = z.infer<typeof MarketplaceSkillSummary>

/** Ordered by slug. `next_cursor` is the last slug when more follow, else `null`. */
export const MarketplaceSearchResponse = z.object({
  items: z.array(MarketplaceSkillSummary).max(50),
  next_cursor: Slug.nullable(),
})
export type MarketplaceSearchResponse = z.infer<typeof MarketplaceSearchResponse>

export const MarketplaceSkillVersion = z.object({
  version: Semver,
  published_at: z.iso.datetime({ offset: true }),
  changelog: z.string().max(5000),
  /** SHA-256 (hex) over the definition, requirements and files: see `catalogContentHash`. */
  content_hash: z.string().regex(/^[0-9a-f]{64}$/),
  min_runtime_version: Semver.nullable(),
})
export type MarketplaceSkillVersion = z.infer<typeof MarketplaceSkillVersion>

/** The skill with every published version, newest first. */
export const MarketplaceSkillResponse = MarketplaceSkillSummary.extend({
  description: z.string().max(20000),
  icon: z.string().max(40),
  versions: z.array(MarketplaceSkillVersion),
})
export type MarketplaceSkillResponse = z.infer<typeof MarketplaceSkillResponse>

/** A supporting file with its contents; `sha256` and `size_bytes` are of the UTF-8 content. */
export const MarketplaceSkillFile = SkillFileEntry.extend({
  content: z.string().max(100000),
})
export type MarketplaceSkillFile = z.infer<typeof MarketplaceSkillFile>

/**
 * Everything to install one version: SKILL.md's body is `definition.instructions`, and
 * `content_hash` can be recomputed from `definition`, `requirements` and `files`. The `ETag` is
 * `"<content_hash>"`; `If-None-Match` answers 304 (not audited). `files` are ordered by path.
 */
export const MarketplaceSkillFilesResponse = z.object({
  slug: Slug,
  version: Semver,
  content_hash: z.string().regex(/^[0-9a-f]{64}$/),
  definition: SkillDefinition,
  requirements: Requirements,
  files: z.array(MarketplaceSkillFile).max(50),
})
export type MarketplaceSkillFilesResponse = z.infer<typeof MarketplaceSkillFilesResponse>
```

## Example: search

`GET /api/v1/marketplace/skills?q=tdd&limit=20`

```json
{
  "items": [
    {
      "slug": "test-driven-development",
      "name": "Test-driven development",
      "summary": "Write the failing test first.",
      "category": "testing",
      "tags": ["tdd", "testing"],
      "latest_version": "1.10.0",
      "deprecated": false,
      "deprecation_note": null,
      "installed": { "version": "1.9.0", "enabled": true },
      "policy": "allowed"
    }
  ],
  "next_cursor": null
}
```

## Example: skill

`GET /api/v1/marketplace/skills/test-driven-development`

```json
{
  "slug": "test-driven-development",
  "name": "Test-driven development",
  "summary": "Write the failing test first.",
  "category": "testing",
  "tags": ["tdd", "testing"],
  "latest_version": "1.10.0",
  "deprecated": false,
  "deprecation_note": null,
  "installed": null,
  "policy": "requires_approval",
  "description": "Red, green, refactor.",
  "icon": "flask-conical",
  "versions": [
    {
      "version": "1.10.0",
      "published_at": "2026-10-10T08:00:00Z",
      "changelog": "Adds a checklist.",
      "content_hash": "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
      "min_runtime_version": null
    },
    {
      "version": "1.9.0",
      "published_at": "2026-09-30T08:00:00Z",
      "changelog": "First release.",
      "content_hash": "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
      "min_runtime_version": "0.2.0"
    }
  ]
}
```

## Example: files

`GET /api/v1/marketplace/skills/test-driven-development/versions/1.10.0/files`

```json
{
  "slug": "test-driven-development",
  "version": "1.10.0",
  "content_hash": "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
  "definition": {
    "category": "testing",
    "instructions": "# Test-driven development\n\nWrite the failing test first.",
    "source_url": null
  },
  "requirements": { "permissions": [], "secrets": [], "commands": [], "network": [] },
  "files": [
    {
      "path": "checklist.md",
      "size_bytes": 8,
      "sha256": "5b0c6e0a3d7f1c9e2a4b8d6f0e1c3a5b7d9f2e4c6a8b0d1f3e5a7c9b2d4f6e8a",
      "executable": false,
      "content": "# Checks"
    }
  ]
}
```

## Example: 403

```json
{
  "error": {
    "code": "marketplace_blocked",
    "message": "Your organization's policy does not allow installing this skill.",
    "request_id": "b7748580-c34d-40ee-9d03-817e4455eddd"
  }
}
```
