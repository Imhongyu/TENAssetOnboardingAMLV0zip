export type CaseStatus = 'Ready for Approval' | 'Compliance Review' | 'Suspended' | 'Pending Client Info' | 'In Progress';
export type AMLRisk = 'Low' | 'Medium' | 'High';
export type PIStatus = 'Pass' | 'Fail' | 'Pending';

export interface OnboardingCase {
  id: string;
  name: string;
  type: 'Individual' | 'Corporate';
  fund: string;
  subscription: string;
  pi: PIStatus;
  riskProfile: string;
  amlRisk: AMLRisk;
  exceptions: number;
  status: CaseStatus;
  owner: string;
  createdAt: string;
}

export const CASES: OnboardingCase[] = [
  {
    id: 'TAML-2026-0087',
    name: 'ABC Holdings Limited',
    type: 'Corporate',
    fund: 'Silicon Alpha Global Fund',
    subscription: 'USD 5,000,000',
    pi: 'Pass',
    riskProfile: 'N/A',
    amlRisk: 'Medium',
    exceptions: 2,
    status: 'Compliance Review',
    owner: 'Loretta Cheung',
    createdAt: '10 Aug 2026',
  },
  {
    id: 'TAML-2026-0086',
    name: 'John Chan',
    type: 'Individual',
    fund: 'Ten Fund Global',
    subscription: 'USD 1,000,000',
    pi: 'Pass',
    riskProfile: 'Aggressive 4',
    amlRisk: 'Low',
    exceptions: 0,
    status: 'Ready for Approval',
    owner: 'Rachel Ng',
    createdAt: '09 Aug 2026',
  },
  {
    id: 'TAML-2026-0085',
    name: 'Peter Wong',
    type: 'Individual',
    fund: 'Spring River Greater China Fund',
    subscription: 'USD 800,000',
    pi: 'Fail',
    riskProfile: 'Growth 3',
    amlRisk: 'High',
    exceptions: 3,
    status: 'Suspended',
    owner: 'Loretta Cheung',
    createdAt: '08 Aug 2026',
  },
  {
    id: 'TAML-2026-0084',
    name: 'Global Tech Ltd',
    type: 'Corporate',
    fund: 'Ten Fund Global',
    subscription: 'USD 2,500,000',
    pi: 'Pass',
    riskProfile: 'N/A',
    amlRisk: 'Low',
    exceptions: 0,
    status: 'Ready for Approval',
    owner: 'Rachel Ng',
    createdAt: '07 Aug 2026',
  },
  {
    id: 'TAML-2026-0083',
    name: 'Emily Lau',
    type: 'Individual',
    fund: 'Silicon Alpha Global Fund',
    subscription: 'USD 600,000',
    pi: 'Pass',
    riskProfile: 'Aggressive 4',
    amlRisk: 'Medium',
    exceptions: 1,
    status: 'Compliance Review',
    owner: 'Loretta Cheung',
    createdAt: '06 Aug 2026',
  },
  {
    id: 'TAML-2026-0082',
    name: 'Sunrise Capital Partners',
    type: 'Corporate',
    fund: 'Silicon Alpha Global Fund',
    subscription: 'USD 10,000,000',
    pi: 'Pass',
    riskProfile: 'N/A',
    amlRisk: 'Medium',
    exceptions: 1,
    status: 'Pending Client Info',
    owner: 'Rachel Ng',
    createdAt: '05 Aug 2026',
  },
  {
    id: 'TAML-2026-0081',
    name: 'Michael Yuen',
    type: 'Individual',
    fund: 'Ten Fund Global',
    subscription: 'USD 450,000',
    pi: 'Pass',
    riskProfile: 'Balanced 2',
    amlRisk: 'Low',
    exceptions: 0,
    status: 'In Progress',
    owner: 'Rachel Ng',
    createdAt: '04 Aug 2026',
  },
];

export const ACTIVE_CASE = CASES[0];
