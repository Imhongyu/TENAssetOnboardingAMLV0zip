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

// ── Phase 2B: Document extraction types ───────────────────────────────────────

export type ExtractionStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'EXTRACTED'
  | 'OCR_REQUIRED'
  | 'FAILED';

export type VerificationStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'CORRECTED'
  | 'REJECTED'
  | 'NOT_APPLICABLE';

export interface DocumentExtraction {
  id: string;
  firm_id: string;
  case_id: string;
  document_id: string;
  version: number;
  extraction_status: ExtractionStatus;
  extractor_name: string;
  extractor_version: string | null;
  page_count: number | null;
  character_count: number | null;
  /** extracted_text is stored DB-side only — NEVER returned to the browser */
  failure_code: string | null;
  failure_message_safe: string | null;
  created_by: string;
  created_at: string;
  completed_at: string | null;
}

export interface DocumentExtractedField {
  id: string;
  firm_id: string;
  case_id: string;
  document_id: string;
  extraction_id: string;
  field_name: string;
  candidate_value: string | null;
  normalized_value: string | null;
  confidence: number | null;
  source_page: number | null;
  source_snippet: string | null;
  verification_status: VerificationStatus;
  verified_value: string | null;
  verified_by: string | null;
  verified_at: string | null;
  created_at: string;
}

export interface ExtractionWithFields extends DocumentExtraction {
  fields: DocumentExtractedField[];
}

// ─── KYC Evidence Model (Phase 3A) ────────────────────────────────────────────

export type KycValueType = 'TEXT' | 'DATE' | 'NUMBER' | 'BOOLEAN';

/**
 * Firm-specific mapping from an extracted document field name to a canonical
 * KYC evidence key. Read-only for all application roles (admin via SQL Editor only).
 */
export interface KycFieldMapping {
  id: string;
  firm_id: string;
  document_type: string;
  extracted_field_name: string;
  /** Canonical key in the form <category>.<semantic>, e.g. "address_proof.name". */
  canonical_key: string;
  value_type: KycValueType;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Append-only canonical KYC evidence fact.
 * Created automatically by the DB trigger on CONFIRMED/CORRECTED field verification.
 * No UPDATE or DELETE for any application role.
 *
 * ⚠ value_text / value_date / value_number / value_boolean may contain PII.
 * Never copy to audit logs, error messages, or console output.
 */
export interface KycEvidenceFact {
  id: string;
  firm_id: string;
  case_id: string;
  /** Canonical key, e.g. "address_proof.name". */
  canonical_key: string;
  value_type: KycValueType;
  /** ⚠ PII. Only non-null when value_type = 'TEXT'. */
  value_text:    string  | null;
  /** ⚠ PII. Only non-null when value_type = 'DATE'. ISO 8601 date string. */
  value_date:    string  | null;
  /** ⚠ PII. Only non-null when value_type = 'NUMBER'. */
  value_number:  number  | null;
  /** Only non-null when value_type = 'BOOLEAN'. Reserved for future phases. */
  value_boolean: boolean | null;
  /** Provenance — which document/extraction/field produced this fact. */
  source_document_id:        string;
  source_extraction_id:      string;
  source_extracted_field_id: string;
  source_document_type:      string;
  source_extraction_version: number;
  source_verification_status: 'CONFIRMED' | 'CORRECTED';
  verified_by:  string;
  verified_at:  string;
  created_at:   string;
}

/**
 * Shape returned by GET /api/cases/[id]/kyc-evidence.
 *
 * evidence_state = 'CURRENT'    → source_extraction_id is the latest extraction for the document.
 * evidence_state = 'SUPERSEDED' → a newer extraction exists; this fact is from an earlier version.
 *
 * NOTE: 'CURRENT'/'SUPERSEDED' describes extraction recency only — NOT a KYC determination.
 */
export interface KycEvidenceResponse {
  id:            string;
  canonical_key: string;
  value_type:    string;
  /** ⚠ PII. Typed effective value from the DB evidence fact. */
  effective_value: string | number | boolean | null;
  source: {
    document_id:         string;
    document_type:       string;
    extraction_id:       string;
    extraction_version:  number;
    field_id:            string;
    verification_status: string;
    verified_by:         string;
    verified_by_name:    string;
    verified_at:         string;
  };
  /** Extraction recency indicator. Not a KYC decision. */
  evidence_state: 'CURRENT' | 'SUPERSEDED';
  created_at: string;
}

// ─── API response shapes ───────────────────────────────────────────────────────

export interface ApiError {
  error: string;
  code?: string;
}

export interface CasesListResponse {
  cases: Case[];
  total: number;
}
