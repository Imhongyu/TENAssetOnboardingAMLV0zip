---
name: Supabase client architecture (TEN Asset)
description: Three-client pattern — server SSR client (anon key via cookies), admin client (service role, server only), no browser client. All auth flows server-side.
---

## Three-client pattern

### lib/supabase/server.ts — `createClient()`
- Uses `SUPABASE_URL` + `SUPABASE_ANON_KEY` (Replit secrets, NOT NEXT_PUBLIC_)
- Uses `@supabase/ssr` `createServerClient` with Next.js cookies()
- Used in: Server Components, API routes, Server Actions, proxy.ts
- Handles normal user-session operations (SELECT/INSERT/UPDATE via RLS)

### lib/supabase/admin.ts — `createAdminClient()`
- Uses `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (Replit secrets)
- Uses `@supabase/supabase-js` `createClient` with `autoRefreshToken: false, persistSession: false`
- Used ONLY for: (a) writing `security_events` when no user session exists (LOGIN_FAILURE), (b) writing `audit_events` from API routes (bypasses RLS insert restriction), (c) supabase.auth.admin.* MFA admin flows
- **NEVER expose to browser, never log, never return to client**

### No browser client
- No `NEXT_PUBLIC_` keys set or needed
- All auth flows (login, MFA enroll, MFA verify) use Server Actions
- MFA enrollment returns QR code data URL from server to client (safe — it's a data URI)

**Why:** Maximum security — no Supabase credentials in browser bundles.

**How to apply:** Any new feature that needs Supabase access must go through a Server Component, API route, or Server Action — never a client component calling Supabase directly.
