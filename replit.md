# TEN Asset – Account Opening / AML Assessment Workbench

## Project Overview

A desktop-first institutional compliance web application built in **Next.js 14 + React + TypeScript**.

This is **V0** — a polished, fully-clickable prototype using dummy/mock data only. No database, no authentication, no external API calls, no real client data.

### Product Purpose
Institutional client onboarding and AML compliance workbench for a Hong Kong SFC Type 4/9 licensed asset manager (TEN Asset Management Limited).

## Tech Stack

- **Framework**: Next.js 14 (App Router)
- **Language**: TypeScript
- **Styling**: Inline React styles (no CSS framework)
- **Data**: Static dummy data in `lib/data/`
- **Port**: 5000

## How to Run

```bash
npm run dev
```

The app runs on port 5000.

## Project Structure

```
app/                    # Next.js App Router
  layout.tsx            # Root layout with Inter font
  page.tsx              # Main SPA shell (view switcher)
  globals.css           # Global CSS reset and variables

components/
  layout/               # Sidebar, Topbar
  dashboard/            # KPI cards, cases table, AI assistant panel
  case-workspace/       # CaseWorkspace + all 9 case tabs
    tabs/               # Overview, Documents, KYC, PI, Risk, AML, Forms, Exceptions, Audit
  views/                # Full-page views (Cases, Documents, Review, Approvals, Rules, Reports, Audit)
  shared/               # StatusPill, Card, Button, Modal
  modals/               # NewCaseModal

lib/
  data/
    cases.ts            # Dummy onboarding cases
    rules.ts            # Compliance rules (incl. TAML-AML-F16-001)

data/ten_onboarding_v0/ # Original V0 HTML/CSS/JS prototype (reference only)
```

## Key Compliance Features

- **Dashboard**: KPI cards + live case queue + case workspace + AI assistant panel
- **Case Workspace**: 9 tabs — Overview, Documents, KYC, PI Assessment, Risk Profile, AML Assessment, Forms, Exceptions, Audit Trail
- **AML Section F Q16**: Locked Firm Rule TAML-AML-F16-001, Answer = NO, AI override disabled
- **Assessment Type Legend**: Evidence / Calculation Engine / Firm Rule / Compliance Judgment
- **Approvals**: Human-only decision page
- **Rules Engine**: Version-controlled rules with locked rule support
- **Audit Trail**: Immutable event log with event type labelling

## V0 Boundaries

- No database
- No authentication
- No real client data
- No document OCR / LLM calls
- No form generation
- No production security

## User Preferences

- V0 only — dummy data
- Institutional compliance workflow must be preserved
- AI assistant is secondary interface, not primary
- Evidence / Calculation / Firm Rule / Compliance Judgment distinctions must be preserved
- Section F Q16 = NO as locked Firm Rule (TAML-AML-F16-001)
