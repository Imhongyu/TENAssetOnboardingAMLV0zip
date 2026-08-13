/**
 * Security event logger — server-side only.
 *
 * Wraps calls to the public.fn_log_security_event() SECURITY DEFINER function.
 * That function is the sole authorised INSERT path into public.security_events.
 *
 * All identity resolution (user_id, firm_id) is performed server-side inside
 * the PostgreSQL function via auth.uid() — never trust client-supplied values.
 *
 * NEVER import this in client components ('use client').
 */

import type { SupabaseClient } from '@supabase/supabase-js';

// Whitelisted event types — must match fn_log_security_event's allowed_types array
export type SecurityEventType =
  | 'LOGIN_SUCCESS'
  | 'LOGIN_FAILURE'
  | 'MFA_ENROLLED'
  | 'MFA_VERIFIED'
  | 'MFA_FAILURE'
  | 'LOGOUT'
  | 'CASE_VIEWED'
  | 'PERMISSION_DENIED'
  | 'SESSION_EXPIRED';

export interface SecurityLogOptions {
  /** UUID of the case, if this event relates to a specific case. */
  caseId?: string | null;
  /** Logical resource category, e.g. 'case', 'profile'. */
  resourceType?: string | null;
  /** Logical resource identifier (UUID or other stable ID). */
  resourceId?: string | null;
  /** Whether the attempted action succeeded. Defaults to true. */
  success?: boolean;
  /**
   * Non-sensitive contextual metadata.
   * NEVER include passwords, TOTP codes, tokens, or secrets here.
   */
  metadata?: Record<string, unknown> | null;
}

/**
 * Log a security event by calling the fn_log_security_event() DB function.
 *
 * The supabase client passed in must be a server-side client (from
 * lib/supabase/server.ts). The function derives user identity from the
 * request JWT automatically — no user_id/firm_id need to be supplied here.
 *
 * Errors are logged to console.error (visible in server logs) but never thrown
 * — security logging failure must not interrupt the user's primary action.
 */
export async function logSecurityEvent(
  supabase: SupabaseClient,
  eventType: SecurityEventType,
  opts: SecurityLogOptions = {}
): Promise<void> {
  const { error } = await supabase.rpc('fn_log_security_event', {
    p_event_type:    eventType,
    p_case_id:       opts.caseId    ?? null,
    p_resource_type: opts.resourceType ?? null,
    p_resource_id:   opts.resourceId  ?? null,
    p_success:       opts.success  ?? true,
    p_metadata:      opts.metadata ?? null,
  });

  if (error) {
    // Visible in server logs — safe diagnostics without exposing credentials
    console.error(`[security-logger] Failed to log ${eventType}:`, error.message);
  }
}
