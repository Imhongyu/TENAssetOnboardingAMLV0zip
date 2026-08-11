# TEN Asset – Account Opening / AML Workbench V0

This is a **front-end-only clickable prototype** for the institutional onboarding / AML assessment product discussed with Kelvin.

## What is included
- Dashboard with onboarding KPIs and case queue
- Clickable sidebar navigation
- Case workspace with tabs:
  - Overview
  - Documents & AI extraction
  - KYC / Golden Client Record
  - Professional Investor assessment
  - Risk Profile
  - AML Assessment
  - Forms
  - Exceptions
  - Case Audit Trail
- Locked firm rule example for **AML Section F Q16 = NO**
- Compliance review and human approval screens
- Rules engine screen
- Reports and audit-trail mockups
- Dummy data only

## How to run
Open `index.html` in a browser.

For Replit, import this folder as a static HTML/CSS/JS project and run with any static server.

## V0 boundaries
- No database
- No authentication
- No real client data
- No document OCR / LLM calls
- No form generation
- No production security

## Recommended V1 sequence
1. Convert to Next.js + TypeScript.
2. Connect Supabase/Postgres.
3. Add authentication and role-based access.
4. Implement case/document tables.
5. Add secure document upload.
6. Add structured AI extraction with evidence citations.
7. Add Golden Client Record reconciliation.
8. Add deterministic rules engine.
9. Add PI / risk / AML calculations.
10. Add exception workflow and human approvals.
11. Add immutable audit logs.
12. Add PDF/form population.

## Replit Agent starter prompt
Use the contents of `REPLIT_PROMPT.md`.
