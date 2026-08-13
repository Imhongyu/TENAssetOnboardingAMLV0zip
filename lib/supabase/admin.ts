import { createClient } from '@supabase/supabase-js';

/**
 * Trusted backend Supabase client using the service-role secret credential.
 *
 * This client bypasses Row Level Security and is authorised to execute
 * fn_log_security_event() via the service_role EXECUTE grant.
 *
 * Credential: SUPABASE_SERVICE_ROLE_KEY (server-only environment variable).
 * A sb_secret_... key (SUPABASE_SECRET_KEY) is preferred if provisioned in
 * the environment; use SUPABASE_SERVICE_ROLE_KEY until then.
 *
 * Invariants — must be preserved:
 *   • Never prefixed NEXT_PUBLIC_ — never accessible to browser code
 *   • Uses @supabase/supabase-js directly — does NOT inherit user cookies
 *     or the SSR session from @supabase/ssr
 *   • persistSession: false — no token stored server-side
 *   • autoRefreshToken: false — no background refresh
 *   • detectSessionInUrl: false — no URL-based session hijack surface
 *
 * Use only for:
 *   1. Calling fn_log_security_event() to write security_events
 *   2. supabase.auth.admin.* operations (e.g. MFA factor management)
 *
 * Normal case / fund / profile operations must continue using the user JWT
 * client (lib/supabase/server.ts) with RLS enforced.
 */
export function createAdminClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error(
      'Missing Supabase service role configuration: ' +
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in environment secrets.'
    );
  }
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: {
        autoRefreshToken:  false,
        persistSession:    false,
        detectSessionInUrl: false,
      },
    }
  );
}
