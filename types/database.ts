// Database types for TEN Asset AML Workbench V1

export type UserRole = 'ADMIN' | 'COMPLIANCE_OFFICER' | 'RELATIONSHIP_MANAGER' | 'VIEWER';

export type DocumentType =
  | 'Identity Document'
  | 'Address Proof'
  | 'Bank Statement'
  | 'Portfolio Statement'
  | 'Corporate Document'
  | 'Source of Wealth'
  | 'Source of Funds'
  | 'Subscription Document'
  | 'Other';

export type DocumentStatus = 'Uploaded' | 'Processing' | 'Verified' | 'Rejected';

export interface Document {
  id: string;
  firm_id: string;
  case_id: string;
  uploaded_by: string;
  document_type: DocumentType;
  original_filename: string;
  storage_bucket: string;
  storage_path: string;
  mime_type: string;
  file_size_bytes: number;
  sha256: string | null;
  status: DocumentStatus;
  created_at: string;
  updated_at: string;
  uploader?: Pick<Profile, 'id' | 'full_name' | 'role'>;
}
export type ClientType = 'Individual' | 'Corporate / Institutional';
export type CaseStatus =
  | 'Draft'
  | 'In Progress'
  | 'Compliance Review'
  | 'Ready for Approval'
  | 'Approved'
  | 'Rejected'
  | 'On Hold';

export interface Firm {
  id: string;
  name: string;
  short_name: string;
  sfc_ce_number: string | null;
  jurisdiction: string;
  data_region: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  firm_id: string;
  email: string;
  full_name: string;
  role: UserRole;
  job_title: string | null;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
  firms?: Firm;
}

export interface Fund {
  id: string;
  firm_id: string;
  name: string;
  short_name: string;
  fund_type: string | null;
  base_currency: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Case {
  id: string;
  firm_id: string;
  case_number: string;
  client_name: string;
  client_type: ClientType;
  fund_id: string | null;
  subscription_amount: number | null;
  subscription_currency: string;
  status: CaseStatus;
  assigned_to: string | null;
  created_by: string | null;
  internal_note: string | null;
  created_at: string;
  updated_at: string;
  funds?: Fund;
  assignee?: Profile;
  creator?: Profile;
}

export interface AuditEvent {
  id: string;
  firm_id: string;
  case_id: string | null;
  user_id: string | null;
  event_type: string;
  entity_type: string | null;
  entity_id: string | null;
  description: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
  profiles?: Pick<Profile, 'id' | 'full_name' | 'role'>;
}

export interface SecurityEvent {
  id: string;
  firm_id: string | null;
  user_id: string | null;
  case_id: string | null;
  event_type: string;
  resource_type: string | null;
  resource_id: string | null;
  success: boolean;
  metadata: Record<string, unknown> | null;
  created_at: string;
  profiles?: Pick<Profile, 'id' | 'full_name' | 'role'>;
}

// API response shapes
export interface ApiError {
  error: string;
  code?: string;
}

export interface CasesListResponse {
  cases: Case[];
  total: number;
}
