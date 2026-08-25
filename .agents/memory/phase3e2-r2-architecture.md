---
name: Phase 3E-2 R2 acceptance architecture
description: Approved transaction and cleanup boundaries for future Phase 3E-2 live acceptance work.
---

Use staged operations with compensating cleanup. Database-only acceptance may
use a rollback-isolated lane only after a separately authorized live preflight
confirms `Preference-Applied: tx=rollback`. Tests requiring another independent
session to observe a state use a separate bounded committed-concurrency lane.

**Why:** Supabase Auth/MFA and database operations do not share one atomic
transaction. A rolled-back change cannot be observed by a second session, while
committed case/concurrency actions can create immutable audit or security
evidence.

**How to apply:** Keep Auth/MFA lifecycle cleanup separate and ownership-bound.
For committed concurrency, declare exact synthetic fixture/run attribution,
removable business rows, retained immutable evidence, and final count bounds.
Never delete immutable audit/security rows merely to simulate zero residue.

For a rollback-capability probe specifically, never use an immutable
audit/security/compliance endpoint as the test mutation. If no existing
ordinary mutation has a proven exact recovery path, require a purpose-built
isolated primitive and complete the ownership/catalog proof before any live
probe.

**Why:** A failed capability probe is precisely when rollback may be absent;
using immutable evidence would create non-removable residue in the failure
case.

**How to apply:** Treat this as a precondition for live rollback verification,
not as a cleanup exception. Scope any resulting proof to the exact role and
endpoint tested; do not infer it applies to unrelated Auth, RLS, or RPC paths.

For a future committed Lane 2 implementation, use a private acceptance-control
registry for exact fixture ownership and cleanup. Do not retain public
audit_events or security_events that reference synthetic cleanup targets:
their firm/case/profile foreign keys prevent exact anchor cleanup. Record the
bounded committed-concurrency receipt in a no-business-FK private control-plane
evidence store instead, and fail reconciliation if public immutable evidence
references the synthetic graph.

**Why:** This preserves the immutable production records and the requirement
that no synthetic business anchors remain after a bounded committed run.

**How to apply:** Keep the control plane inaccessible to behavioral users,
grant only narrow service-role function execution, and preserve Migration 023
case-DML revocation. Two independent PostgreSQL sessions themselves require no
schema support; the control plane supplies ownership, cleanup, and evidence
controls only.