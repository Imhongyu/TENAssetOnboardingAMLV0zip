---
name: Phase 3E-2 Task 89 — stale cleanup-target premise
description: A bounded live-cleanup spec can reference a target already remediated by an earlier session's follow-up; always reverify live before assuming the premise still holds.
---

A user-provided live-cleanup spec described one known orphan Auth user
(exact id prefix, persona, marker) as still present, citing an earlier
investigation. Live reverification (Auth-admin API list + independent
direct-SQL `auth.users` count, two separate code paths) showed zero Auth
users existed on the project at all — the object had already been deleted
and absence-confirmed by a different, already-completed session's follow-up
cleanup script, whose result artifact recorded the exact same user id.

**Why:** long-running multi-session projects accumulate real live state
changes between sessions; a spec drafted from an older investigation's
findings is a snapshot, not a live fact. Nothing in this project's tooling
invalidates a stale spec automatically.

**How to apply:** always run the fresh, independent, read-only
reverification a bounded live-cleanup spec requires before its delete step,
even when the described target sounds authoritative. If reverification
shows the target is already absent, that is a legitimate, provable PASS
(post-delete-absence and residue-zero are satisfied trivially and more
strongly than a fresh single-object delete would prove) — report it as
"target already remediated, confirmed by independent live check," not as a
blocker, and not by silently re-narrating an old deletion as if it just
happened. Cross-check via two independent methods (e.g. Auth-admin HTTP API
and direct SQL) when "zero of something" is the safety-critical claim.
