---
name: Acceptance schema authority boundary
description: When the acceptance harness may enforce production fixture and concurrency semantics.
---

Do not implement or certify complete fixture-materialization, evidence-reconciliation,
or G1/G2 production semantics from incomplete or inferred mappings. Require a frozen,
authoritative source for every fixture key's table, ownership, parent relations,
retention/consumer rules, and for the G1/G2 ordered final-state contracts.

**Why:** Partial graph and high-level concurrency documents cannot safely define what
production validation must create, retain, reject, or reconcile. Inventing those details
would make a local PASS assertion misleading.

**How to apply:** Keep adapters fail-closed and allow only schema/timeline-independent
primitives until a reviewed contract supplies the complete mapping and exact sequence.
Treat the absence of that contract as a scope-expansion gate, not as permission to
derive behavior from fixture names or test fakes.