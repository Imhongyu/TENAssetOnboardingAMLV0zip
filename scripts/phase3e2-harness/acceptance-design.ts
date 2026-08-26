export interface AcceptanceCase {
  readonly id: string;
  readonly mode: "catalog-read-only" | "authenticated-transactional";
  readonly requirement: string;
  readonly auditSafe: boolean;
  readonly lane:
    | "catalog"
    | "rollback-isolated"
    | "bounded-committed-f"
    | "bounded-committed-concurrency";
}

/**
 * Audit-producing calls must occur in transactions that are explicitly rolled
 * back. This preserves the project's immutable audit trail while allowing
 * behavior verification on synthetic rows.
 */
export const ACCEPTANCE_PLAN: readonly AcceptanceCase[] = [
  { id: "E1", mode: "catalog-read-only", requirement: "No direct cases I/U/D privilege for PUBLIC, anon, authenticated, or service_role; authenticated SELECT remains.", auditSafe: true, lane: "catalog" },
  { id: "E2", mode: "catalog-read-only", requirement: "Exactly one restrictive cases_aal2 policy requires aal2.", auditSafe: true, lane: "catalog" },
  { id: "E3", mode: "catalog-read-only", requirement: "Three case RPC signatures, returns, security definer, empty search path, and ACLs are exact.", auditSafe: true, lane: "catalog" },
  { id: "E4", mode: "catalog-read-only", requirement: "Audit trigger function and cases trigger are exact with no direct execution grant.", auditSafe: true, lane: "catalog" },
  { id: "E5", mode: "catalog-read-only", requirement: "Five PI/CPI RPCs have exact definitions and authenticated-only execute.", auditSafe: true, lane: "catalog" },
  { id: "E6", mode: "catalog-read-only", requirement: "Link function has lock/version/currentness/soft-history/privacy controls.", auditSafe: true, lane: "catalog" },
  { id: "F1", mode: "authenticated-transactional", requirement: "Direct DML is denied for every principal.", auditSafe: true, lane: "rollback-isolated" },
  { id: "F2", mode: "authenticated-transactional", requirement: "Genuine AAL1 cannot read; AAL2 same-firm can; AAL2 cross-firm cannot.", auditSafe: true, lane: "rollback-isolated" },
  { id: "F3", mode: "authenticated-transactional", requirement: "Create-case positive and field/role/firm negative matrix.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F4", mode: "authenticated-transactional", requirement: "Update-details positive and protected-field/shape/firm negative matrix.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F5", mode: "authenticated-transactional", requirement: "Case and link audit payloads exclude internal_note and link_note.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F6", mode: "authenticated-transactional", requirement: "Workflow transition role/state/tenant/AAL matrix.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F7", mode: "authenticated-transactional", requirement: "All five effective additional-role authorization matrices.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F8", mode: "authenticated-transactional", requirement: "CPI assessment creation/config active and tenant gates.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F9", mode: "authenticated-transactional", requirement: "DOCUMENT same-case and status allowlist matrix.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F10", mode: "authenticated-transactional", requirement: "KYC_FACT same-case, anchor, and extraction-currentness matrix.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F11", mode: "authenticated-transactional", requirement: "PI_EVIDENCE same-case, anchor, and extraction-currentness matrix.", auditSafe: false, lane: "bounded-committed-f" },
  { id: "F12", mode: "authenticated-transactional", requirement: "Duplicate, soft-remove, preserved history, and eligible relink matrix.", auditSafe: false, lane: "bounded-committed-f" },
];

export function auditRollbackRequired(test: AcceptanceCase): boolean {
  return test.lane === "rollback-isolated" && !test.auditSafe;
}

export function committedFExecutionRequired(test: AcceptanceCase): boolean {
  return test.lane === "bounded-committed-f";
}