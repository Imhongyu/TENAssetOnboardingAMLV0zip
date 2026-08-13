/**
 * Security event logger — server-side only, service-role client.
 *
 * TRUST BOUNDARY
 * ──────────────
 * This module uses a dedicated service-role Supabase client (lib/supabase/admin.ts)
 * to call public.fn_log_security_event(). That function is the ONLY authorised
 * INSERT path into public.security_events.
 *
 * The service-role key:
 *   • lives only in Replit Secrets / environment variables
 *   • is never prefixed NEXT_PUBLIC_
 *   • is instantiated once per call via createAdminClient()
 *   • never travels to the browser
 *
 * IDENTITY
 * ────────
 * The caller (a Server Action or API Route) is responsible for resolving the
 * real user session via supabase.auth.getUser() and fetching the profile before
 * calling logSecurityEvent(). This module does NOT accept user identity from
 * browser form data or client state.
 *
 * AAL ENFORCEMENT
 * ───────────────
 * Callers are responsible for verifying the required assurance level BEFORE
 * invoking this function. For LOGIN_SUCCESS, MFA_VERIFIED, and CASE_VIEWED,
 * the calling Server Action must confirm aal === 'aal2' via
 * supabase.auth.mfa.getAuthenticatorAssuranceLevel() before logging.
 * This module does not receive or re-check the JWT — that check stays in the
 * trusted server code that has access to the user session client.
 *
 * NEVER import this in client components ('use client').
 */

import { createAdminClient } from '@/lib/supabase/admin';

// Whitelisted event types — must match fn_log_security_event's allowed_types.
// Note: LOGIN_FAILURE is intentionally absent. Unauthenticated failed-login
// evidence is captured by Supabase native Auth logs. No anon RPC is exposed.
export type SecurityEventType =
  | 'PRIMARY_AUTH_SUCCESS'  // Password auth succeeded (AAL1 stage only)
  | 'LOGIN_SUCCESS'         // Full mandatory auth flow complete; AAL2 reached
  | 'MFA_ENROLLED'          // TOTP factor enrolled and verified (first time)
  | 'MFA_VERIFIED'          // TOTP challenge passed; AAL2 confirmed (login)
  | 'MFA_FAILURE'           // TOTP code rejected
  | 'LOGOUT'                // User deliberately signed out
  | 'CASE_VIEWED'           // Authenticated AAL2 user opened a case workspace
  | 'PERMISSION_DENIED'     // Whitelisted; no active call sites in V1 Phase 1
  | 'SESSION_EXPIRED';      // Whitelisted; no active call sites in V1 Phase 1

/**
 * Server-resolved user context.
 * Must be derived from supabase.auth.getUser() + a profiles query on the server.
 * Never accept these values from browser form data.
 */
export interface SecurityLogContext {
  /** UUID from supabase.auth.getUser() — server-verified */
  userId: string;
  /** firm_id from public.profiles — server-resolved */
  firmId: string;
}

export interface SecurityLogOptions {
  /**
   * UUID of the case, if this event relates to a specific case.
   * Required for CASE_VIEWED. Must be null for auth-only events.
   */
  caseId?: string | null;
  /**
   * Non-sensitive contextual metadata.
   * NEVER include: passwords, TOTP codes/secrets, QR payloads, JWTs,
   * refresh tokens, Supabase keys, cookies, or auth headers.
   */
  metadata?: Record<string, unknown> | null;
}

/**
 * Log a security event via the fn_log_security_event() SECURITY DEFINER function.
 *
 * Uses the service-role admin client — the only role that can EXECUTE
 * fn_log_security_event. Neither anon nor authenticated browser sessions can
 * reach this function.
 *
 * Errors are logged to console.error (server logs) but never thrown —
 * security logging failure must not interrupt the user's primary action.
 *
 * @param context  Server-resolved user identity (userId + firmId)
 * @param eventType  One of the whitelisted SecurityEventType values
 * @param opts  Optional case reference and safe metadata
 */
export async function logSecurityEvent(
  context: SecurityLogContext,
  eventType: SecurityEventType,
  opts: SecurityLogOptions = {}
): Promise<void> {
  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error(
      `[security-logger] Admin client unavailable — cannot log ${eventType}:`,
      err
    );
    return;
  }

  const { error } = await adminClient.rpc('fn_log_security_event', {
    p_user_id:    context.userId,
    p_firm_id:    context.firmId,
    p_event_type: eventType,
    p_case_id:    opts.caseId    ?? null,
    p_metadata:   opts.metadata  ?? null,
  });

  if (error) {
    console.error(
      `[security-logger] Failed to log ${eventType} for user ${context.userId}:`,
      error.message
    );
  }
}
