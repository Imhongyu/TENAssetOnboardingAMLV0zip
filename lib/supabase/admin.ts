import { createClient } from '@supabase/supabase-js';

/**
 * Service-role admin client. NEVER expose this to the browser.
 * Use only for:
 *   1. Writing security_events when no user session is available (e.g. LOGIN_FAILURE)
 *   2. supabase.auth.admin.* operations (MFA admin flows)
 */
export function createAdminClient() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Missing Supabase service role configuration');
  }
  return createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    }
  );
}
