# Replit Agent Prompt — TEN Asset Onboarding / AML Workbench V0

Build a polished desktop-first internal compliance web application called **TEN Asset – Account Opening / AML Assessment Workbench**.

Use the provided V0 HTML/CSS/JS as the visual and interaction reference. Rebuild it in **Next.js + React + TypeScript** using reusable components. Do NOT add a database, authentication, real APIs, or real customer data yet. Use dummy data only.

## Product purpose
This is an institutional client onboarding and AML compliance workbench for a Hong Kong SFC Type 4/9 licensed asset manager. The product should feel like an enterprise compliance platform, not a chatbot.

## Required navigation
- Dashboard
- Cases
- Documents
- Compliance Review
- Approvals
- Templates & Rules
- Reports
- Audit Trail

## Dashboard
Show KPI cards:
- Open Cases
- Pending Client Info
- Compliance Review
- Critical Exceptions
- Ready for Approval

Show an onboarding case table with columns:
- Client / Entity
- Type
- Fund
- Subscription Amount
- PI Status
- Risk Profile
- AML Risk
- Exceptions
- Status

Use dummy cases including ABC Holdings Limited, John Chan and Peter Wong.

## Case workspace
Selected case: ABC Holdings Limited, corporate/institutional client, Silicon Alpha Global Fund, USD 5m, Compliance Review Required.

Tabs:
- Overview
- Documents
- KYC
- PI Assessment
- Risk Profile
- AML Assessment
- Forms
- Exceptions
- Audit Trail

### Overview
Show onboarding progress, key information, AI case summary, and open issues.

### Documents
Use a 3-column layout:
- document list
- document viewer mockup
- AI extracted data with confidence and evidence source

### KYC
Show a Golden Client Record and evidence reconciliation.

### PI Assessment
Show corporate PI threshold and a qualifying-asset calculation table. Result: Professional Investor – Pass.

### AML Assessment
Show AML section scores and a locked Firm Rule card:
- Rule ID: TAML-AML-F16-001
- Section F – Product/Service/Transactions Risk
- Q16 – Holding cash or assets
- Answer: NO
- AI Override: disabled
- Rationale: question refers to Ten Asset Management Limited, not the fund; TAML does not hold client money/client assets.

### Forms
Show form completion for Subscription Agreement, PI Assessment, AML Risk Assessment Questionnaire, AML Report.

### Exceptions
Show critical/medium exception cards with action buttons.

### Approvals
Human-only decision page with Request More Info and Approve Onboarding buttons.

### Rules Engine
Show version-controlled rules including:
- Individual PI threshold HKD 8m
- Corporate portfolio threshold HKD 8m
- Corporate total assets threshold HKD 40m
- Address proof validity 90 days
- TAML AML F-Q16 = NO (locked)

### Audit Trail
Show timestamped immutable-style events labelled Human Review, AI Extraction, Calculation Engine, Rules Engine.

## Visual style
- Dark navy left sidebar
- White/light-grey workspace
- Royal-blue primary actions
- Green pass states
- Amber review states
- Red critical states
- Dense institutional layout
- Small typography, compact tables
- Rounded but restrained cards
- Desktop first
- Responsive down to tablet

## Critical UX principle
The AI must be secondary to the structured workflow. The system should communicate:
**AI prepares → evidence supports → exceptions surface → human reviews → system records approval.**

Create reusable components, realistic dummy data, and polished interactions. Do not implement backend logic yet.
