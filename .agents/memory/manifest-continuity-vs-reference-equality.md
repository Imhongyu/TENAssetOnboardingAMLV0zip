---
name: Manifest continuity vs reference equality for ownership checks
description: Why cleanup/residue ownership checks against an evolving runtime state must use a semantic continuity proof, not object-reference equality against a bootstrap-time snapshot.
---

When a runtime object legitimately mutates by being replaced with a new
frozen copy on every state transition (e.g. an immutable manifest advanced
via `Object.freeze`d copies as fields get captured), any downstream check
that gates a real side effect (a DELETE, a mutation, a "this is mine"
decision) must never compare that object by reference against a snapshot
captured earlier in the same run. Once any field has legitimately advanced,
reference equality is permanently false for the rest of the run -- so the
gate silently and unconditionally fails from that point on, with no
exception and no visible symptom other than "the side effect never
happens." This is a silent-no-op class of bug: it looks like nothing is
wrong until you specifically check whether the expected mutation occurred.

**Why:** Found in a `createR2ManifestBoundExecutionSupport`-style adapter:
`request.manifest !== manifest` (closure-captured at bootstrap) was used as
the ownership gate for cleanup DELETEs. Every real run captures at least
one generated ID before cleanup runs, so the gate was always false in
practice -- confirmed by first running the affected test file BEFORE
touching any code and observing the exact assertion it failed on (zero
DELETE attempts), rather than only reasoning from reading the code. A
sibling instance of the same bug existed in a second function in the same
closure (a residue-read wrapper) that closed over the same stale snapshot.

**How to apply:** Replace reference/identity comparisons on evolving
immutable state with an explicit "is `candidate` a legitimate evolution of
`baseline`" proof function: assert every field that must NEVER change
(run/marker/config identity, bound auth/identity bindings, the set of
known keys, every value not on an explicit "this may evolve" allowlist) is
byte-identical, and only allow the specific allowlisted fields to differ
(and even then, only via non-empty / non-colliding checks, not "differs is
fine"). Make that function throw on violation (fail closed) rather than
return a boolean -- a manifest that fails continuity is not "nothing to
clean up", it is a foreign or corrupted state, and treating it as "not
owned" masks real bugs. When one function in a shared closure has this bug,
grep sibling functions in the same closure for the same closed-over stale
variable; the same defect class often repeats there unnoticed because the
first instance's failure masks reaching the second.
