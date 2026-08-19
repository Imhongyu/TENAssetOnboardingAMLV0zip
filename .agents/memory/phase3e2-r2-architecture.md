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