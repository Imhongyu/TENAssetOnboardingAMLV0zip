---
name: Root-cause hypothesis vs proof
description: A plausible-sounding failure story that matches a known trap shape is not automatically correct; verify by reproducing with real high-level code and fake low-level I/O before recording it as fact.
---

An inferred root cause for an intermittent or live-only failure can survive into memory as "confirmed" when it was actually inferred from a symptom's shape (e.g. "this looks like two subsystems fighting over the same cleanup") rather than from a code trace or reproduction. The inference can be wrong even when it fits a recognized general trap pattern, because plausibility is not proof.

**Why this matters:** downstream repair work built on an unverified hypothesis targets the wrong mechanism entirely — e.g. building idempotency/state-tracking machinery for a "double delete" that a full trace later shows is structurally unreachable, while the real defect (a different sub-step's precondition guard) goes unfixed until someone re-derives it from scratch.

**How to apply:** before repairing a live-only defect whose root cause is described only in a summary/memory note rather than a code citation, re-trace it: build a minimal local reproduction using real high-level production code with fake low-level I/O, and log which sub-step actually throws and why. Only repair the demonstrated point; if it can't be reproduced this way, say so explicitly rather than guessing.
