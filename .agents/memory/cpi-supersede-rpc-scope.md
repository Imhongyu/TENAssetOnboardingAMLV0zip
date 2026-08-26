---
name: fn_supersede_cpi_assessment firm-wide version lookup
description: Why a raw-SQL acceptance harness must not literally call fn_supersede_cpi_assessment when it needs a dedicated, non-shared questionnaire_version ancestor.
---

`fn_supersede_cpi_assessment` (migration 014) copies `pi_case_classification_id`
and `cpi_scope_config_id` verbatim from the prior row into the successor, but
does NOT copy `questionnaire_version_id`. It re-derives it with a firm-wide
query: `WHERE firm_id = ... AND is_active = true AND effective_to IS NULL
ORDER BY effective_from DESC LIMIT 1`. That lookup ignores case/scope and can
silently resolve to any other active version fixture already seeded for the
same firm.

**Why:** A synthetic harness that wants a fully dedicated ancestor chain (no
shared/F-suite fixture reuse) cannot get that guarantee by calling this RPC
as-is if the firm already has another active questionnaire version — the
"most recent effective_from" row wins, not the dedicated one.

**How to apply:** Confirm whether the caller is a raw SQL connection under a
narrowly-scoped role (no real `auth.uid()`/AAL2 JWT) before assuming it goes
through this RPC at all — this and sibling SECURITY DEFINER RPCs reject
connections without a real auth context, so a raw acceptance-role harness
must perform the INSERT/UPDATE columns itself, giving it full control to copy
the dedicated version deterministically instead of relying on the RPC's
firm-wide re-derivation. Same pattern applies to any other RPC step whose
internal lookup is broader (firm-wide) than the fixture-chain scope the
caller actually wants.
