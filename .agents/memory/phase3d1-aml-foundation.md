---
name: Phase 3D-1 — AML Questionnaire Foundation
description: Architecture decisions, table structure, and seed constraints for Migration 018 (AML questionnaire foundation).
---

# Phase 3D-1 — AML Questionnaire Foundation

## Migration file
`supabase/migrations/018_aml_questionnaire_foundation.sql` — written, NOT yet applied.

## Table inventory (8 tables)
`aml_questionnaire_versions`, `aml_question_config`, `aml_question_sub_options`,
`aml_risk_categories`, `aml_presumptive_risk_rules`, `aml_firm_response_rules`,
`aml_assessments`, `aml_responses`

## RPCs (2)
- `fn_create_aml_assessment(p_case_id UUID, p_client_type_snapshot TEXT, p_effective_date DATE, p_review_date DATE DEFAULT NULL) → UUID`
- `fn_save_aml_response(p_assessment_id UUID, p_question_config_id UUID, p_response_value TEXT DEFAULT NULL) → UUID`

## client_type_snapshot values (TEXT, not DB enum)
`'INDIVIDUAL'`, `'CORPORATE_PARTNERSHIP'`, `'TRUST'`
Mapped from `cases.client_type` enum: `'Individual'` → `INDIVIDUAL`; `'Corporate / Institutional'` → caller specifies CORPORATE_PARTNERSHIP or TRUST.

## Section applicability
| Section | Questions | client_applicability |
|---------|-----------|----------------------|
| A | Q1–Q5 | ALL |
| B | Q6–Q8 | ALL |
| C | Q9–Q11 | CORPORATE_ONLY |
| D | Q12–Q13 | INDIVIDUAL_ONLY |
| E | Q14–Q15 | ALL |
| F | Q16–Q19 | ALL |

TRUST clients: Sections C and D are derived NOT_APPLICABLE (no physical rows stored). TAML must confirm.

## NOT_APPLICABLE design
No physical NOT_APPLICABLE rows ever stored. Applicability is derived at query time from `client_type_snapshot` vs `aml_question_config.client_applicability`. This is a deliberate deviation from CPI which had NOT_APPLICABLE response_status rows.

## Q13 anomaly (locked)
`AML-D-Q13` has YES in the HIGH column of source document but question is framed affirmatively (consistency = YES = low concern). No rule row seeded. Anomaly documented in `aml_question_config.notes`. Zero rule rows for Q13 by design.

## F16 firm rule
`TAML-AML-F16-001`: Q16 (Does TAML hold client money/assets?) forced to NO. Auto-created by `fn_create_aml_assessment` with `response_origin = 'FIRM_RULE'`, `recorded_by = NULL`. Officers cannot override via `fn_save_aml_response` (firm-rule gate enforced).

## Seed counts (must match after apply)
- Versions: 1 (`TAML_AML_ANNEX_D_2023_03`)
- Questions: 19 (codes AML-A-Q1 … AML-F-Q19)
- Sub-options: 13 (Q6: 9, Q10: 2, Q11: 2)
- Risk categories: 3 (HIGH/ENHANCED_CDD, MEDIUM/STANDARD_CDD, LOW/SIMPLIFIED_CDD)
- Presumptive HIGH rules: 9 (Q2, Q3, Q4, Q5, Q7, Q8, Q15, Q17, Q18 → YES → HIGH)
- Firm response rules: 1 (TAML-AML-F16-001)

## MULTI_SELECT response_value format
Stored as a JSON array of option_codes (TEXT), e.g. `'["SINGLE_INDIVIDUAL","PRIVATE_CORPORATE"]'`. Validated as valid non-empty JSON array inside `fn_save_aml_response`.

## Advisory lock namespaces
- `AML_ASSESSMENT_CREATE:<firm_id>:<case_id>`
- `AML_RESPONSE:<firm_id>:<assessment_id>:<question_config_id>`

## Audit events
- `AML_ASSESSMENT_CREATED` — includes `client_type_snapshot`, `questionnaire_version_code`, `effective_date`; response_value NOT logged.
- `AML_RESPONSE_SAVED` — includes `question_code`, `section`, `question_number`; response_value NOT logged.

**Why:** AML response content is confidential AML risk data. Including it in the audit log would make it discoverable outside the controlled AML access path.

## TAML Compliance actions required before production
1. Confirm Q13 HIGH trigger direction
2. Confirm Section C applicability for TRUST clients
3. Confirm Section D applicability for TRUST clients
4. Validate all 19 question texts against current Annex D policy document
5. Confirm March 2023 questionnaire is still the operative version
6. Confirm mapping of 'Corporate / Institutional' to CORPORATE_PARTNERSHIP vs TRUST
