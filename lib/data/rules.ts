export interface ComplianceRule {
  id: string;
  category: string;
  rule: string;
  value: string;
  version: string;
  status: 'Active' | 'Inactive' | 'Draft';
  locked: boolean;
  effectiveDate: string;
  description?: string;
}

export const RULES: ComplianceRule[] = [
  {
    id: 'PI-IND-001',
    category: 'PI',
    rule: 'Individual Portfolio Threshold',
    value: 'HKD 8m',
    version: '1.2',
    status: 'Active',
    locked: false,
    effectiveDate: '01 Jan 2026',
    description: 'Minimum portfolio value for an individual to qualify as a Professional Investor under SFO.',
  },
  {
    id: 'PI-CORP-001',
    category: 'PI',
    rule: 'Corporate Portfolio Threshold',
    value: 'HKD 8m',
    version: '1.1',
    status: 'Active',
    locked: false,
    effectiveDate: '01 Jan 2026',
    description: 'Minimum portfolio value for a corporate entity to qualify as a Professional Investor.',
  },
  {
    id: 'PI-CORP-002',
    category: 'PI',
    rule: 'Corporate Total Assets Threshold',
    value: 'HKD 40m',
    version: '1.0',
    status: 'Active',
    locked: false,
    effectiveDate: '01 Jan 2026',
    description: 'Minimum total assets for a corporate entity to qualify as a Professional Investor.',
  },
  {
    id: 'KYC-ADDR-001',
    category: 'KYC',
    rule: 'Address Proof Validity',
    value: '90 days',
    version: '1.0',
    status: 'Active',
    locked: false,
    effectiveDate: '01 Mar 2026',
    description: 'Address proof documents must be dated within 90 days of submission.',
  },
  {
    id: 'TAML-AML-F16-001',
    category: 'AML',
    rule: 'Section F Q16 — Holding Cash or Assets',
    value: 'NO · Locked',
    version: '1.0',
    status: 'Active',
    locked: true,
    effectiveDate: '10 Aug 2026',
    description:
      'This question refers to Ten Asset Management Limited, not the underlying fund. TAML does not hold client money or client assets. Fund assets are held by custodians, brokers, banks or administrators. AI override is disabled for this rule.',
  },
  {
    id: 'AML-CDD-001',
    category: 'AML',
    rule: 'Enhanced Due Diligence Trigger',
    value: 'Score ≥ 25',
    version: '1.3',
    status: 'Active',
    locked: false,
    effectiveDate: '15 Apr 2026',
    description: 'Cases with AML score of 25 or higher automatically trigger Enhanced Due Diligence.',
  },
  {
    id: 'DOC-SOW-001',
    category: 'KYC',
    rule: 'Source of Wealth Documentation',
    value: 'Required for High AML',
    version: '1.0',
    status: 'Active',
    locked: false,
    effectiveDate: '01 Jan 2026',
    description: 'Documentary evidence of source of wealth is mandatory for all High AML risk cases.',
  },
];
