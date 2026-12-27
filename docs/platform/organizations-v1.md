# GET /api/v1/organizations (platform API v1, additive)

Source of truth: `packages/shared/src/api/v1/organizations.ts` in kete-code-platform (`OrganizationsResponse`).
Added 2026-12-25 for `kete org list` and `kete org switch`.
Auth: `Authorization: Bearer <kete key>` with the key `kete login` made (kind `cli`). Any other
key: 403 `forbidden`, because it may be shared.
Errors: the standard error shape. 404 = a platform older than this route: say switching isn't available.
Decode leniently: unknown fields are ignored and v1 only gains optional fields.

200:
{
  "organizations": [
    { "id": uuid, "name": string, "personal": boolean, "role": string, "current": boolean }
  ]
}

`current` marks the organization this key belongs to. A key belongs to one organization, so switching is a
new sign-in: open `/cli/authorize` as `kete login` does, with `&organization=<id>`. The page refuses an
organization the signed-in person isn't a member of. The old key stays valid until it is revoked
(`POST /api/v1/cli/logout`), so revoke it after the new one is stored.
