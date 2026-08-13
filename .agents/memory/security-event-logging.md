---
name: Security event logging architecture
description: How security events are written — SECURITY DEFINER RPC function, not direct admin client inserts
---

## Rule
Security events are logged by calling `public.fn_log_security_event()` via `supabase.rpc()` from
server-side code (server actions, server components). Never insert directly into `security_events`
via the admin client from application code.

**Why:** Admin client direct inserts were silently failing (caught, error swallowed, zero rows written).
The SECURITY DEFINER function runs as postgres and can INSERT regardless of RLS/grant restrictions.
Errors from `supabase.rpc()` surface to `console.error` via the logger wrapper — no longer invisible.

## How to apply
- Import `logSecurityEvent` from `lib/security/logger.ts` in any server-side file that needs to log.
- Pass the server-side Supabase client — user identity is derived from `auth.uid()` inside the DB function; do NOT pass user_id/firm_id.
- For LOGIN_FAILURE (no authenticated session): the anon client calls the RPC; the function permits LOGIN_FAILURE from unauthenticated callers only.
- Migration file: `supabase/migrations/003_security_event_logging.sql` — must be run in Supabase SQL Editor.

## Supported event types (whitelisted in fn_log_security_event)
LOGIN_SUCCESS, LOGIN_FAILURE, MFA_ENROLLED, MFA_VERIFIED, MFA_FAILURE,
LOGOUT, CASE_VIEWED, PERMISSION_DENIED, SESSION_EXPIRED

## Touch points
- `app/login/actions.ts` — loginAction (LOGIN_SUCCESS, LOGIN_FAILURE), logoutAction (LOGOUT)
- `app/mfa-verify/actions.ts` — verifyMFAAction (MFA_VERIFIED, MFA_FAILURE)
- `app/mfa-enroll/actions.ts` — verifyEnrollmentAction (MFA_ENROLLED, MFA_FAILURE)
- `app/(app)/cases/[id]/page.tsx` — CasePage server component (CASE_VIEWED)

## Security constraints (enforced inside fn_log_security_event)
- Whitelisted event types only — unknown type raises exception
- Identity always from auth.uid() — caller cannot supply user_id/firm_id
- Anonymous callers (LOGIN_FAILURE) restricted to that event type only
- case_id validated to belong to the caller's firm before insert
- search_path = '' (empty) — prevents search_path injection
