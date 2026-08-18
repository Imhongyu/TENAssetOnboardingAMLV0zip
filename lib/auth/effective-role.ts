/**
 * lib/auth/effective-role.ts
 *
 * Centralized server-only effective-role helper for Phase 3E-2.
 *
 * TRUST MODEL
 * ───────────
 * • Authenticates via auth.getUser() — never trusts client-supplied claims.
 * • Verifies current AAL2 before fetching additional roles.
 * • Fetches active profile from the same-user check on profiles.
 * • Reads active profile_additional_roles only after AAL2 is established.
 * • Never uses service_role client.
 * • Never trusts a client-supplied firm ID or role.
 *
 * EFFECTIVE ROLE SEMANTICS
 * ────────────────────────
 * An effective role is the UNION of:
 *   • the primary profiles.role (always present and active)
 *   • any active profile_additional_roles.role (revoked_at IS NULL)
 *
 * CAPACITY SELECTION
 * ──────────────────
 * No capacity picker. Deterministic by the database RPC logic.
 * Application code uses this helper to display which acting capacity will
 * be attributed, and to gate routes at the application layer (defence-in-depth).
 *
 * Example: a person with primary COMPLIANCE_OFFICER and additional
 * RESPONSIBLE_OFFICER has effectiveRoles = ['COMPLIANCE_OFFICER', 'RESPONSIBLE_OFFICER'].
 */

import { createClient } from '@/lib/supabase/server';
import type { UserRole } from '@/types/database';

export interface ActorContext {
  userId: string;
  firmId: string;
  primaryRole: UserRole;
  additionalRoles: UserRole[];
  effectiveRoles: UserRole[];
  /** Is AAL2 verified? Always true when returned (throws otherwise). */
  isAal2: boolean;
  /** Full name for display only. */
  fullName: string;
}

/** Structured error codes for authentication/authorization failures. */
export type AuthErrorCode =
  | 'AUTH_REQUIRED'
  | 'AAL2_REQUIRED'
  | 'PROFILE_INACTIVE'
  | 'FORBIDDEN';

export class AuthError extends Error {
  constructor(
    public readonly code: AuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Resolves the authenticated actor's full effective-role context.
 *
 * Throws AuthError when:
 *  - No authenticated user (AUTH_REQUIRED)
 *  - AAL2 not satisfied (AAL2_REQUIRED)
 *  - Profile inactive or not found (PROFILE_INACTIVE)
 *
 * @param supabase — optional pre-created user-JWT client (created internally if omitted)
 */
export async function resolveActorContext(supabase?: Awaited<ReturnType<typeof createClient>>): Promise<ActorContext> {
  const client = supabase ?? await createClient();

  // ── 1. Authenticate ────────────────────────────────────────────────────────
  const { data: { user }, error: userError } = await client.auth.getUser();
  if (userError || !user) {
    throw new AuthError('AUTH_REQUIRED', 'Authentication required');
  }

  // ── 2. Verify AAL2 ────────────────────────────────────────────────────────
  const { data: aalData, error: aalError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aalError || aalData?.currentLevel !== 'aal2') {
    throw new AuthError('AAL2_REQUIRED', 'MFA verification required (AAL2)');
  }

  // ── 3. Fetch active profile ───────────────────────────────────────────────
  const { data: profile, error: profileError } = await client
    .from('profiles')
    .select('id, firm_id, full_name, role, is_active')
    .eq('id', user.id)
    .single();

  if (profileError || !profile || !profile.is_active || !profile.firm_id) {
    throw new AuthError('PROFILE_INACTIVE', 'Profile not found or inactive');
  }

  // ── 4. Fetch active additional roles (after AAL2 is confirmed) ────────────
  // Only active grants (revoked_at IS NULL) for the same profile.
  // FAIL CLOSED: if the additional-role query fails, we cannot safely determine
  // the actor's effective permissions. Throw rather than silently defaulting to
  // primary-role-only — this prevents privilege escalation via a broken query.
  const { data: additionalRoleRows, error: additionalRolesError } = await (client as any)
    .from('profile_additional_roles')
    .select('role')
    .eq('profile_id', profile.id)
    .eq('firm_id', profile.firm_id)
    .is('revoked_at', null);

  if (additionalRolesError) {
    // Fail closed: cannot safely resolve effective roles without this query.
    throw new AuthError('PROFILE_INACTIVE', 'Unable to resolve effective role context');
  }

  const additionalRoles: UserRole[] = (additionalRoleRows ?? []).map(
    (r: { role: string }) => r.role as UserRole
  );

  const primaryRole = profile.role as UserRole;

  // Effective roles = primary ∪ additional (deduplicated)
  const effectiveRoleSet = new Set<UserRole>([primaryRole, ...additionalRoles]);
  const effectiveRoles = Array.from(effectiveRoleSet);

  return {
    userId: user.id,
    firmId: profile.firm_id as string,
    primaryRole,
    additionalRoles,
    effectiveRoles,
    isAal2: true,
    fullName: profile.full_name as string,
  };
}

/**
 * Returns true if the actor holds the given role as an effective role.
 */
export function hasEffectiveRole(actor: ActorContext, role: UserRole): boolean {
  return actor.effectiveRoles.includes(role);
}

/**
 * Asserts that the actor holds at least one of the permitted roles.
 * Throws AuthError('FORBIDDEN') if none match.
 */
export function requireEffectiveRole(actor: ActorContext, ...permitted: UserRole[]): void {
  const hasAny = permitted.some(r => actor.effectiveRoles.includes(r));
  if (!hasAny) {
    throw new AuthError(
      'FORBIDDEN',
      `Role required: ${permitted.join(' or ')}`,
    );
  }
}

/**
 * Determines the acting role for display purposes, following the accepted
 * deterministic precedence rules from Migration 022:
 *  CO → ADMIN → RM (for CO/ADMIN/RM actions)
 *  RO acts as RO only (separately attributed)
 */
export function resolveActingRole(
  actor: ActorContext,
  context: 'write_exception' | 'note_exception' | 'hold' | 'ro_decision' | 'workflow' | 'create_case',
): UserRole | null {
  const e = actor.effectiveRoles;
  switch (context) {
    case 'ro_decision':
      return e.includes('RESPONSIBLE_OFFICER') ? 'RESPONSIBLE_OFFICER' : null;
    case 'note_exception':
      // CO → ADMIN → RM
      if (e.includes('COMPLIANCE_OFFICER')) return 'COMPLIANCE_OFFICER';
      if (e.includes('ADMIN')) return 'ADMIN';
      if (e.includes('RELATIONSHIP_MANAGER')) return 'RELATIONSHIP_MANAGER';
      return null;
    case 'write_exception':
    case 'hold':
      // CO → ADMIN only — RM cannot raise exceptions or place/release holds.
      // Matches fn_raise_case_exception and fn_place/release_case_hold precedence.
      if (e.includes('COMPLIANCE_OFFICER')) return 'COMPLIANCE_OFFICER';
      if (e.includes('ADMIN')) return 'ADMIN';
      return null;
    case 'workflow':
    case 'create_case':
      // CO → ADMIN → RM
      if (e.includes('COMPLIANCE_OFFICER')) return 'COMPLIANCE_OFFICER';
      if (e.includes('ADMIN')) return 'ADMIN';
      if (e.includes('RELATIONSHIP_MANAGER')) return 'RELATIONSHIP_MANAGER';
      return null;
    default:
      return null;
  }
}
