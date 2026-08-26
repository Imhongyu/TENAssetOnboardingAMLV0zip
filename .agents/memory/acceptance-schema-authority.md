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

**How to apply:** The project-level executable fixture manifest, fixture/FK/consumer
matrix, exact G1/G2 contract, and separate auxiliary fixture-manifest boundary now
provide the required mapping and sequence. Before implementing adapter support, read
those governance records and enforce them verbatim. Keep auxiliary fixtures outside
the frozen committed-F manifest and use the approved read-only combined view. Treat
any future gap as a scope-expansion gate, not permission to derive behavior from
fixture names or test fakes.