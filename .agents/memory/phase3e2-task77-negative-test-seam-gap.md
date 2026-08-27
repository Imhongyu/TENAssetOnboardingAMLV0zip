---
name: Phase 3E-2 Task 77 — negative-test seam composition gap
description: Reviewing a "fails closed" claim requires one test where the real high-level logic AND the real low-level implementation run together over a faked negative I/O result; proving each half separately (real logic + fake implementation, or real implementation + no caller) does not establish the claim.
---

Task #77 reviewed Task #76's "ban not enforced => whole lifecycle fails
closed" claim and found it was backed by two regressions that each covered
only half the seam: one called the real low-level transport method directly
over fake HTTP (never went through the real orchestrator), and one called
the real orchestrator over an entirely fake transport object (never ran the
real low-level implementation). Neither, nor the two combined, demonstrates
that the real orchestrator wired to the real implementation actually fails
when the real implementation's fake-HTTP-simulated negative case fires.

**Why:** a defect exactly at the seam between the two — e.g. a future
refactor that wraps the real call in a try/catch and swallows it — would
leave both existing regressions green while breaking the real path. This
mirrors earlier findings in the same review chain ("passing isolated tests
≠ wired", "ban-acceptance ≠ ban-enforcement"): a capability can be true in
two separate narrow tests without being true end-to-end.

**How to apply:** when reviewing a "fails closed on a broken low-level
signal" claim, explicitly ask which test uses (a) the real high-level
caller, (b) the real low-level implementation, and (c) a faked *result*
from the lowest-level I/O only (not a faked implementation). If no single
test satisfies all three, the claim is unproven regardless of how many
partial regressions exist.
