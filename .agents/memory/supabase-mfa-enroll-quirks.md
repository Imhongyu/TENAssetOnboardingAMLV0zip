---
name: Supabase MFA Enrollment Quirks
description: GoTrue friendly_name uniqueness constraint and admin-API cleanup pattern for mfa.enroll()
---

## Rule
Before calling `supabase.auth.mfa.enroll()` from a server component, use the GoTrue admin REST API to delete any existing **unverified** TOTP factors for the user. Do NOT use user-level `mfa.unenroll()` alone — it can fail silently (missing error check) or be blocked by AAL requirements.

**Why:**  
GoTrue enforces a per-user `friendly_name` uniqueness constraint on MFA factors. If a previous page load (or earlier enrollment attempt) left an unverified TOTP factor with the same `friendlyName`, the next call to `mfa.enroll()` returns HTTP 422: "A factor with the friendly name X for this user already exists." User-level `mfa.unenroll()` may also require AAL2 in some GoTrue configurations, making it unreliable from an AAL1 server component.

**How to apply:**  
1. Call `GET ${SUPABASE_URL}/auth/v1/admin/users/${userId}` with the service role key — response includes `factors[]` array with `{ id, factor_type, status, friendly_name }`.
2. Filter for `factor_type === 'totp' && status === 'unverified'`.
3. For each, call `DELETE ${SUPABASE_URL}/auth/v1/admin/users/${userId}/factors/${factorId}` (service role key). Expect HTTP 200.
4. If any factor is `verified`, redirect to `/mfa-verify` — the user already has MFA set up.
5. Only then call `supabase.auth.mfa.enroll()`.

The admin REST API bypasses all AAL requirements and works from any server context (middleware, server component, route handler).
