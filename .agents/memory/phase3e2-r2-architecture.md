---
name: Phase 3E-2 acceptance architecture
description: Transaction, cleanup, and disposable-environment boundaries for future Phase 3E-2 live acceptance work.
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
registry for exact fixture ownership only after resolving the public-evidence
retention conflict. The public audit/security records have non-cascading
firm/case/profile foreign keys, so retained G2 public evidence prevents cleanup
of those synthetic anchors. A no-business-FK control-plane receipt may be
supplemental observation evidence only; it cannot replace Task 31's required
public G2 evidence.

**Why:** The current zero-residual-business-row requirement conflicts with G2's
required committed public audit evidence under the real FK semantics. Replacing
the event would lose production-audit provenance; deleting/nulling/cascading it
would weaken immutability.

**How to apply:** The selected path is one separate disposable synthetic
Supabase project, freshly bootstrapped from repository migrations 001–023 and
structurally equivalent to the accepted main-POC Migration 023 surface. Retain
the exact declared G2 evidence-anchor graph there, then dispose of the project
only after sanitized evidence capture and a separate human gate. Migration 024
is not required for this acceptance path. Keep control-plane access narrow,
preserve Migration 023 case-DML revocation, and model Auth-created profile IDs
as external ownership anchors. Two independent PostgreSQL sessions themselves
 require no schema support.

Future rollback-isolated F3–F12 execution requires a separate disposable-
environment capability probe: one service-role PostgREST write to a temporary
acceptance-only object after structural equivalence, an exact
Preference-Applied: tx=rollback acknowledgement, and one independent exact-ID
zero-residue read. No retry is allowed.

**Why:** A committed public/business mutation cannot safely prove rollback, and
header presence or zero residue alone is insufficient. The capability proof
must not alter Migration 023 or create evidence that cleanup cannot remove.

**How to apply:** Scope the receipt to the exact disposable project, endpoint,
probe caller category, run, migration hash, and structural-equivalence result;
do not require that probe caller to equal a behavioral actor. Derive the future
gate boolean only from PASS, then require every rollback-isolated F3–F12
behavioral request to send and receive an exact rollback acknowledgement plus
its own final-state proof. Block F3–F12 for every other state. G1 keeps its
explicit database transaction proof; G2 stays committed and independent.

The current R2 disposable target is not structurally equivalent enough for any
live acceptance step: its catalog has no match for the accepted `ensure_rls`
event trigger bound to `public.rls_auto_enable()`.

**Why:** Direct R2 catalog validation confirmed the case-DML, trigger-helper,
and Migration-024-absence requirements, but returned zero matching RLS
automation objects. This is a material collateral-security mismatch from the
accepted baseline, not a query-construction failure.

**How to apply:** Keep all Lane 2 runtime integration and behavioral acceptance
blocked for this target. Do not recreate or alter the automation without a
separate authorization; any investigation or remediation requires a new,
explicitly scoped live-validation plan.

Superseding local scope reconciliation classified the historical
`ensure_rls`/`public.rls_auto_enable()` binding as an environment-specific
main-POC extra outside canonical Migration-023 equivalence. Clean R2 is
structurally equivalent for the canonical surface.

**Why:** Historical Task #25 evidence proves the binding predates Migration 023,
is not created or required by Migrations 001–023, cannot fire during Migration
023, and was classified benign for that migration. R2 independently has all
explicit Migration-023 RLS and security controls.

**How to apply:** Do not add or recreate this automation in R2. Structural PASS
does not authorize rollback probes, behavioral acceptance, deployment, or Lane
2 runtime execution; those remain separate explicit gates.

R2 PostgREST does not currently support the required request-scoped rollback
capability for the acceptance runner. A current R2 secret-key POST with
`Prefer: tx=rollback, return=representation` returned only
`Preference-Applied: return=representation`, and the exact probe row persisted
in an independent PostgreSQL check.

**Why:** The explicit `tx=rollback` acknowledgement is mandatory; zero residue
alone would not be enough. Here both the missing acknowledgement and persisted
row prove the capability is unavailable, although the temporary probe table was
cleaned up successfully.

**How to apply:** Keep rollback-isolated F3–F12 and all live Lane 2 runtime
work blocked. Do not infer a retry is safe; a different endpoint/configuration
or remediation path requires separate explicit authorization and a new bounded
probe.

R2 has no observed in-database `pgrst.db_tx_end` override at the relevant
authenticator/postgres, role-wide, or all-role/all-database catalog scopes.
The R2 `postgres` administrative role has `CREATEROLE`, so the narrow
acceptance-only database-role setting path is viable; managed activation is not.

**Why:** The active commit behavior matches the PostgREST default, and the
catalog proves a conceptual `ALTER ROLE authenticator IN DATABASE postgres`
path. But `db_tx_end` must be treated as non-reloadable and local evidence
does not prove a supported hosted Data API/PostgREST restart mechanism.

**How to apply:** Do not execute the setting or a restart. Keep Task #33 and
rollback-isolated F3–F12 blocked until a separately authorized, documented
managed activation path is proven; reset the same database-specific setting
after acceptance unless governance explicitly retains it.

Committed disposable F1–F12 acceptance is a viable replacement candidate for
the unsupported request-scoped rollback path, but it may be implemented only
after every check has a source-approved request, caller/AAL, exact business
delta, audit/security count, cleanup class, retained-referent graph, and
final-state assertion.

**Why:** The accepted harness fixes scenario intent, personas, AAL states, and
some canonical RPC/event families, but several checks still use abstract
operation labels with no complete wire payload, event ledger, or cleanup
mapping. Treating those gaps as harmless would permit unreviewed committed
business effects and immutable evidence.

**How to apply:** Use a new committed-F plan/result/validator rather than
weakening the existing G2 concurrency plan. Preserve G1 database rollback and
G2 committed-concurrency semantics. Block implementation and live binding for
any check with a NOT PROVABLE critical field; use only a run-owned two-firm
fixture graph and retain immutable-event referents exactly until disposal.

The F1–F12 committed-disposable contract is now normatively frozen for future
local implementation: exact synthetic personas, narrow PostgREST/RPC actions,
business/event deltas, Class A/B/C/D cleanup, and retained referent rules are
defined without any production schema change.

**Why:** Historical materials could not recover every wire-level scenario
detail; the approved normative choices use only existing canonical interfaces,
preserve AAL/RLS/tenant coverage, and turn previous ambiguity into an explicit
testable acceptance contract.

**How to apply:** Local implementation may now add dedicated committed-F
types, validators, narrow production adapters, fixture/reconciliation support,
and local tests. It must remain offline until that implementation receives
actual-file review; G1/G2 semantics, Migration 023, and Migration-024 absence
remain unchanged.

When committed-F bootstrap creates synthetic Auth users, every execution-stage
session and result validation must use the bootstrap-resolved manifest rather
than the caller's initial manifest.

**Why:** The initial manifest cannot know provider-assigned Auth IDs. Comparing
post-bootstrap sessions or results to it rejects valid owned identities even
when the exact caller/AAL/tenant checks pass.

**How to apply:** Validate the initial plan before side effects, bind returned
Auth IDs during bootstrap, then reconstruct and validate the working plan from
the resolved manifest for request sessions, cleanup, and final result checks.

Bootstrap-created Auth users need an explicit authoritative ownership inventory
that is validated against the resolved manifest and closed on every failure
path.

**Why:** Session-based cleanup misses users created before a failed fixture
bootstrap, preflight, or early request. Treating all resolved IDs as owned also
asks local adapters to delete identities they never created.

**How to apply:** A creating adapter returns the exact persona/ID/marker/email
inventory after bootstrap. On bootstrap failure it compensates its partial
inventory itself; afterward the executor closes that inventory in `finally`.
Adapters without such an inventory retain session-owned cleanup behavior.