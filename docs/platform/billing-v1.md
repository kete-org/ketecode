# GET /api/v1/billing (platform API v1, additive)

Source of truth: `packages/shared/src/api/v1/billing.ts` in kete-code-platform (`BillingResponse`).
Added 2026-12-25 for `kete usage`, `kete billing` and the editor extensions.
Auth: `Authorization: Bearer <kete key>` (user or cli key), like `/api/v1/me`. Job keys: 403 `forbidden`.
Errors: the standard error shape. 404 `not_found` = the deployment has the new pricing off: hide everything billing-related, silently.
Decode leniently: unknown fields are ignored and v1 only gains optional fields.

200:
{
  "organization": { "id": uuid, "name": string },
  "plan": {
    "slug": string, "name": string,
    "status": "free" | "active" | "past_due",
    "period_end": ISO-8601 | null,
    "cancel_at_period_end": boolean,
    "renews": boolean                 // false for free, passes and cancelled plans
  },
  "balance_micros": integer,          // spendable now; 10,000 micros = 1 credit = US$0.01
  "allowance_micros": integer,        // granted by the open plan/pass/welcome buckets, net of refunds; 0 = none
  "allowance_remaining_micros": integer,
  "buckets": [                        // null when the key's user may not see billing (org.billing)
    { "type": "welcome"|"plan_monthly"|"pass"|"topup"|"bonus"|"enterprise_pool"|"adjustment",
      "granted_micros": integer, "remaining_micros": integer, "expires_at": ISO-8601 | null }
  ] | null,
  "cloud_hours": { "included_seconds": integer, "used_seconds": integer } | null,
  "entitlements": { "<dotted key>": value, ... },   // partial; an absent key means "not limited here"
  "billing_url": "https://<portal>/billing"
}
