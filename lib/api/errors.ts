/**
 * lib/api/errors.ts
 *
 * Safe error mapping for Phase 3E-2 API routes.
 *
 * RULES
 * ─────
 * • Raw PostgreSQL error messages are never forwarded to the browser.
 * • Sensitive fields (exception subject/details, note text, hold reasons,
 *   resolution rationale, internal notes, AML remarks) must never appear
 *   in error messages, logs, or HTTP responses.
 * • Expected DB business-rule rejections → structured 4xx with code.
 * • Unexpected errors → generic message + server-side log (no body).
 */

import { NextResponse } from 'next/server';
import { AuthError } from '@/lib/auth/effective-role';

// ── Structured error codes ────────────────────────────────────────────────────

export type ApiErrorCode =
  | 'AUTH_REQUIRED'
  | 'AAL2_REQUIRED'
  | 'PROFILE_INACTIVE'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_INPUT'
  | 'INVALID_TRANSITION'
  | 'ACTIVE_HOLD'
  | 'DUPLICATE_ACTIVE_EXCEPTION'
  | 'ROLE_CONFLICT'
  | 'INTERNAL_ERROR';

interface ApiErrorBody {
  error: string;
  code: ApiErrorCode;
}

// ── HTTP responses ────────────────────────────────────────────────────────────

export function errResponse(
  code: ApiErrorCode,
  message: string,
  status: number,
): NextResponse<ApiErrorBody> {
  return NextResponse.json({ error: message, code }, { status });
}

export const AUTH_REQUIRED    = () => errResponse('AUTH_REQUIRED',    'Authentication required', 401);
export const AAL2_REQUIRED    = () => errResponse('AAL2_REQUIRED',    'MFA verification required', 403);
export const PROFILE_INACTIVE = () => errResponse('PROFILE_INACTIVE', 'Profile not found or inactive', 403);
export const FORBIDDEN        = (msg = 'Insufficient permissions') => errResponse('FORBIDDEN', msg, 403);
export const NOT_FOUND        = (msg = 'Not found or access denied') => errResponse('NOT_FOUND', msg, 404);
export const INVALID_INPUT    = (msg: string) => errResponse('INVALID_INPUT', msg, 400);
export const INTERNAL_ERROR   = () => errResponse('INTERNAL_ERROR', 'An unexpected error occurred', 500);

// ── AuthError mapper ──────────────────────────────────────────────────────────

export function handleAuthError(err: AuthError): NextResponse<ApiErrorBody> {
  switch (err.code) {
    case 'AUTH_REQUIRED':    return AUTH_REQUIRED();
    case 'AAL2_REQUIRED':    return AAL2_REQUIRED();
    case 'PROFILE_INACTIVE': return PROFILE_INACTIVE();
    case 'FORBIDDEN':        return FORBIDDEN();
    default:                 return INTERNAL_ERROR();
  }
}

// ── PostgreSQL / RPC error classifier ─────────────────────────────────────────
//
// Maps known RPC RAISE EXCEPTION message prefixes to structured API errors.
// Raw error messages are never forwarded to the browser.

interface ClassifiedError {
  code: ApiErrorCode;
  message: string;
  status: number;
}

/**
 * Classifies a PostgreSQL/RPC error from a known RPC.
 * Returns a safe, structured error without raw DB content.
 */
export function classifyRpcError(raw: string | undefined, rpcContext: string): ClassifiedError {
  const msg = raw ?? '';

  // AAL2 failures
  if (msg.includes('AAL2 MFA required') || msg.includes('AAL2 required')) {
    return { code: 'AAL2_REQUIRED', message: 'MFA verification required', status: 403 };
  }
  // Auth / inactive profile
  if (msg.includes('not authenticated') || msg.includes('profile inactive')) {
    return { code: 'PROFILE_INACTIVE', message: 'Profile not found or inactive', status: 403 };
  }
  // Role failures
  if (msg.includes('role required') || msg.includes('not authorized')) {
    return { code: 'FORBIDDEN', message: 'Insufficient permissions for this action', status: 403 };
  }
  // Not found / cross-firm
  if (msg.includes('not found') || msg.includes('different firm') || msg.includes('does not belong')) {
    return { code: 'NOT_FOUND', message: 'Resource not found or access denied', status: 404 };
  }
  // Hold-related
  if (msg.includes('On Hold') || msg.includes('active hold') || msg.includes('fn_place_case_on_hold') || msg.includes('fn_release_case_hold')) {
    return { code: 'ACTIVE_HOLD', message: 'Case has an active hold — use the hold workflow', status: 409 };
  }
  // Role conflict — classified BEFORE duplicate-exception to avoid mis-routing
  // "duplicate" from role messages being caught by the exception matcher below.
  if (msg.includes('role conflict') || msg.includes('primary role') || msg.includes('already holds') || msg.includes('duplicate grant') || msg.includes('duplicate role')) {
    return { code: 'ROLE_CONFLICT', message: 'Role conflict — this role is already active or conflicts with the primary role', status: 409 };
  }
  // Duplicate exception (checked after ROLE_CONFLICT to avoid ambiguous "duplicate" hits)
  if (msg.includes('OPEN exception') || msg.includes('active exception') || msg.includes('duplicate exception')) {
    return { code: 'DUPLICATE_ACTIVE_EXCEPTION', message: 'An open exception for this source already exists', status: 409 };
  }
  // Transition / workflow errors
  if (msg.includes('terminal') || msg.includes('transition') || msg.includes('already in status') || msg.includes('fn_record_aml_ro_final_decision')) {
    return { code: 'INVALID_TRANSITION', message: 'This status transition is not permitted', status: 409 };
  }
  // Input validation
  if (msg.includes('must be nonblank') || msg.includes('invalid') || msg.includes('disallowed') || msg.includes('unknown') || msg.includes('empty')) {
    return { code: 'INVALID_INPUT', message: 'Invalid input — check the submitted values', status: 400 };
  }
  // Default: internal error (log raw message server-side, never expose)
  return { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', status: 500 };
}

/**
 * Creates a safe error response from an RPC error.
 *
 * rawMessage is used ONLY for classification inside classifyRpcError — it is
 * never logged and never forwarded to the browser.  For unexpected errors,
 * only safe metadata ({ rpcName, code }) is written to the server log so that
 * on-call engineers can correlate without exposing raw PostgreSQL internals.
 */
export function rpcErrResponse(
  rpcName: string,
  rawMessage: string | undefined,
): NextResponse<ApiErrorBody> {
  const classified = classifyRpcError(rawMessage, rpcName);
  if (classified.code === 'INTERNAL_ERROR') {
    // R5: rawMessage is intentionally withheld from the log — it may contain
    // sensitive PostgreSQL internals (table names, constraint values, etc.).
    // Log only the safe, already-classified code and the RPC name.
    console.error('[rpcErrResponse] unexpected error', { rpcName, code: classified.code });
  }
  return errResponse(classified.code, classified.message, classified.status);
}
