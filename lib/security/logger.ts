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
 * invoking this function. This module does not receive or re-check the JWT.
 *
 * NEVER import this in client components ('use client').
 */

import { createAdminClient } from '@/lib/supabase/admin';

// Whitelisted event types — must match fn_log_security_event's allowed_types.
// LOGIN_FAILURE is intentionally absent; captured by Supabase native Auth logs.
export type SecurityEventType =
  // ── Phase 1: Auth events ─────────────────────────────────────────────────
  | 'PRIMARY_AUTH_SUCCESS'  // Password auth succeeded (AAL1 stage only)
  | 'LOGIN_SUCCESS'         // Full mandatory auth flow complete; AAL2 reached
  | 'MFA_ENROLLED'          // TOTP factor enrolled and verified (first time)
  | 'MFA_VERIFIED'          // TOTP challenge passed; AAL2 confirmed (login)
  | 'MFA_FAILURE'           // TOTP code rejected
  | 'LOGOUT'                // User deliberately signed out
  | 'CASE_VIEWED'           // Authenticated AAL2 user opened a case workspace
  | 'PERMISSION_DENIED'     // Whitelisted; no active call sites in V1 Phase 1
  | 'SESSION_EXPIRED'       // Whitelisted; no active call sites in V1 Phase 1
  // ── Phase 2A: Document events ────────────────────────────────────────────
  | 'DOCUMENT_UPLOADED'             // Document successfully stored
  | 'DOCUMENT_VIEWED'               // Signed preview URL generated and returned
  | 'DOCUMENT_DOWNLOADED'           // Signed download URL generated and returned
  | 'DOCUMENT_UPLOAD_REJECTED'      // Upload rejected (MIME / size / auth failure)
  // ── Phase 2B: Extraction events ──────────────────────────────────────────
  | 'DOCUMENT_PROCESSING_COMPLETED' // Extraction finished (EXTRACTED or OCR_REQUIRED)
  | 'DOCUMENT_PROCESSING_FAILED';   // Extraction failed with a system error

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
   * Required for CASE_VIEWED and all DOCUMENT_* events.
   */
  caseId?: string | null;
  /**
   * Non-sensitive contextual metadata.
   * NEVER include: passwords, TOTP codes/secrets, QR payloads, JWTs,
   * refresh tokens, Supabase keys, cookies, auth headers, or file contents.
   * For document events, include document_id here (not as a top-level param).
   */
  metadata?: Record<string, unknown> | null;
}

/**
 * Log a security event via the fn_log_security_event() SECURITY DEFINER function.
 *
 * Uses the service-role admin client — the only role with EXECUTE on
 * fn_log_security_event. Neither anon nor authenticated browser sessions can
 * reach this function.
 *
 * Errors are logged to console.error (server logs) but never thrown —
 * security logging failure must not interrupt the user's primary action.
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
    p_case_id:    opts.caseId   ?? null,
    p_metadata:   opts.metadata ?? null,
  });

  if (error) {
    console.error(
      `[security-logger] Failed to log ${eventType} for user ${context.userId}:`,
      error.message
    );
  }
}
