/**
 * Rule-based candidate field extraction — Phase 2B.
 *
 * SCOPE LIMIT
 * ───────────
 * • Deterministic regex patterns only — no external AI/LLM in this phase.
 * • Candidate fields are advisory only; humans must verify all values.
 * • NEVER fabricate a value: if a pattern does not match, return null.
 * • Source snippets are capped at 150 characters — enough context, no PII dump.
 *
 * CONFIDENCE SCALE (documented here per spec requirement)
 * ───────────────────────────────────────────────────────
 * Confidence is a heuristic estimate of extraction reliability, NOT a scientific
 * certainty score. It reflects how confidently the pattern located the value:
 *
 *   0.85 — LABELED_MATCH:   found immediately after an explicit field label
 *           ("Date of Birth: 01/01/1990"). The label is a strong signal.
 *   0.65 — CONTEXT_MATCH:   found via a contextual pattern that has reasonable
 *           but not definitive correlation to the field type.
 *   0.45 — LOOSE_MATCH:     found via a broad structural heuristic (e.g. an
 *           ALL-CAPS line assumed to be a name). More likely to be wrong.
 *
 * The UI MUST display these as advisory ("Machine-extracted candidate — human
 * verification required") and never treat them as authoritative.
 *
 * SENSITIVE VALUE HANDLING
 * ─────────────────────────
 * Certain field types carry sensitive identifiers (account numbers, ID numbers).
 * The masking function in this module masks the middle portion for list/summary
 * views. Full values are stored in document_extracted_fields.candidate_value
 * server-side and shown only in the verification UI under AAL2.
 *
 * PRIVACY RULES
 * ─────────────
 * • extracted_text is received by this module from the server extraction step.
 * • NEVER log extracted_text or any candidate_value to console or audit logs.
 * • Source snippets may contain personal information — treat with care.
 */

import type { DocumentType } from '@/types/database';

export interface CandidateField {
  field_name: string;
  /** Raw extracted value. Null if pattern did not match. */
  candidate_value: string | null;
  /**
   * Normalised form (e.g. date in YYYY-MM-DD, masked account number).
   * Null if no normalisation applies or candidate_value is null.
   */
  normalized_value: string | null;
  /** Heuristic confidence 0–1. See module-level comment for scale. */
  confidence: number | null;
  /** 1-based page number where the match was found (always null in V1 — text is concatenated). */
  source_page: number | null;
  /** Short context snippet (≤ 150 chars) around the match. No full-text dump. */
  source_snippet: string | null;
}

// ── Confidence constants ───────────────────────────────────────────────────────
const CONF_LABELED  = 0.85;   // found after an explicit field label
const CONF_CONTEXT  = 0.65;   // contextual pattern, reasonable correlation
const CONF_LOOSE    = 0.45;   // broad structural heuristic

// ── Snippet helper ─────────────────────────────────────────────────────────────
/** Extract a context window around a regex match, capped at maxLen characters. */
function snippet(text: string, match: RegExpExecArray, maxLen = 150): string {
  const start = Math.max(0, match.index - 30);
  const end   = Math.min(text.length, match.index + match[0].length + 80);
  return text.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/** Clean a matched value: collapse whitespace, trim. */
function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** Mask the middle portion of a sensitive numeric string (e.g. account / ID number). */
function maskMiddle(s: string): string {
  const digits = s.replace(/\D/g, '');
  if (digits.length <= 4) return s; // too short to mask usefully
  const visible = Math.min(4, Math.floor(digits.length / 4));
  return digits.slice(0, visible) + '·'.repeat(digits.length - visible * 2) + digits.slice(-visible);
}

// ── Pattern helpers ────────────────────────────────────────────────────────────

/**
 * Locate a field value that appears on the SAME LINE immediately after an
 * explicit label, trying each label in order (most-specific first).
 *
 * Guarantees:
 *   • CRLF and bare CR are normalised to LF before matching.
 *   • Non-breaking spaces (U+00A0) are normalised to ordinary spaces.
 *   • Labels are matched case-insensitively with optional whitespace around ':'.
 *   • Capture is bounded by `[^\n]+` — never crosses a line boundary.
 *   • Result is trimmed; returns null when empty.
 *
 * Returns the extracted value and a privacy-safe snippet (≤ 150 chars) of
 * only the matched label+value line, suitable for source_snippet.
 */
function extractLabeledValue(
  text: string,
  labels: string[],
): { value: string; snippetText: string } | null {
  // Normalise line endings and non-breaking spaces once, before any matching.
  const norm = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u00a0/g, ' ');

  for (const label of labels) {
    // Escape any regex-special characters in the label string, then allow
    // internal whitespace runs to match one-or-more whitespace chars.
    const escapedLabel = label
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\s+/g, '\\s+');

    // (?:^|\n) anchors to the start of a line.
    // \s* : \s* tolerates optional spaces around the colon.
    // ([^\n]+) captures exactly one line — never bleeds into the next.
    const re = new RegExp(`(?:^|\\n)${escapedLabel}\\s*:\\s*([^\\n]+)`, 'i');
    const m = re.exec(norm);
    if (m && m[1]) {
      const value = m[1].trim();
      if (value) {
        // Snippet: the matched line only, trimmed, capped at 150 characters.
        const lineText = m[0].replace(/^\n/, '').trim();
        return { value, snippetText: lineText.slice(0, 150) };
      }
    }
  }
  return null;
}

function tryLabeledMatch(
  text: string,
  labelPattern: RegExp,
  fieldName: string
): CandidateField | null {
  const m = labelPattern.exec(text);
  if (!m || !m[1]) return null;
  const value = clean(m[1]);
  if (!value) return null;
  return {
    field_name:        fieldName,
    candidate_value:   value,
    normalized_value:  null,
    confidence:        CONF_LABELED,
    source_page:       null,
    source_snippet:    snippet(text, m),
  };
}

function tryContextMatch(
  text: string,
  pattern: RegExp,
  fieldName: string,
  conf = CONF_CONTEXT
): CandidateField | null {
  const m = pattern.exec(text);
  if (!m || !m[1]) return null;
  const value = clean(m[1]);
  if (!value) return null;
  return {
    field_name:       fieldName,
    candidate_value:  value,
    normalized_value: null,
    confidence:       conf,
    source_page:      null,
    source_snippet:   snippet(text, m),
  };
}

// ── Date normalisation ─────────────────────────────────────────────────────────

/** Attempt to normalise a date string to YYYY-MM-DD. Returns null on failure. */
function normaliseDate(raw: string): string | null {
  // Handle DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY
  const dmy = /^(\d{1,2})[\/\-\.](\d{1,2})[\/\-\.](\d{4})$/.exec(raw.trim());
  if (dmy) {
    const [, d, m, y] = dmy;
    const dd = d.padStart(2, '0');
    const mm = m.padStart(2, '0');
    if (parseInt(mm, 10) >= 1 && parseInt(mm, 10) <= 12 &&
        parseInt(dd, 10) >= 1 && parseInt(dd, 10) <= 31) {
      return `${y}-${mm}-${dd}`;
    }
  }
  // Handle YYYY-MM-DD already
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (ymd) return raw.trim();
  // Handle "01 Jan 2020" / "1 January 2020"
  const months: Record<string, string> = {
    jan:'01',feb:'02',mar:'03',apr:'04',may:'05',jun:'06',
    jul:'07',aug:'08',sep:'09',oct:'10',nov:'11',dec:'12',
  };
  const textDate = /^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/.exec(raw.trim());
  if (textDate) {
    const mon = months[textDate[2].slice(0,3).toLowerCase()];
    if (mon) return `${textDate[3]}-${mon}-${textDate[1].padStart(2,'0')}`;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-document-type extractors
// ─────────────────────────────────────────────────────────────────────────────

function extractIdentityDocumentFields(text: string): CandidateField[] {
  const fields: CandidateField[] = [];

  // full_name — labeled first, then ALL-CAPS line heuristic
  const nameLabeled = tryLabeledMatch(text,
    /(?:full\s+name|surname(?:\s*\/\s*given\s+name)?|name)[:\s]+([A-Za-z][A-Za-z\s\-\.]{2,59})/im,
    'full_name');
  if (nameLabeled) {
    fields.push(nameLabeled);
  } else {
    // Loose heuristic: look for a line of 2–4 ALL-CAPS words (common in passports)
    const capsLine = /\n([A-Z]{2,30}(?:\s[A-Z]{2,30}){1,3})\n/.exec(text);
    if (capsLine) {
      fields.push({
        field_name: 'full_name',
        candidate_value: clean(capsLine[1]),
        normalized_value: null,
        confidence: CONF_LOOSE,
        source_page: null,
        source_snippet: snippet(text, capsLine),
      });
    }
  }

  // date_of_birth
  const dob = tryLabeledMatch(text,
    /(?:date\s+of\s+birth|d\.?o\.?b\.?|born(?:\s+on)?)[:\s.]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'date_of_birth');
  if (dob) {
    dob.normalized_value = normaliseDate(dob.candidate_value ?? '');
    fields.push(dob);
  }

  // nationality
  const nat = tryLabeledMatch(text,
    /(?:nationality|citizen(?:ship)?)[:\s]+([A-Za-z][A-Za-z\s\-]{1,40})/im,
    'nationality');
  if (nat) fields.push(nat);

  // identity_document_number (masked in normalized_value)
  const idNum = tryLabeledMatch(text,
    /(?:passport\s+no\.?|document\s+no\.?|id\s+no\.?|hkid(?:\s+no\.?)?|card\s+no\.?)[:\s.]+([A-Z0-9\(\)]{4,20})/im,
    'identity_document_number');
  if (idNum && idNum.candidate_value) {
    idNum.normalized_value = maskMiddle(idNum.candidate_value);
    fields.push(idNum);
  }

  // identity_document_type
  const docType = tryContextMatch(text,
    /(?:type|document\s+type|travel\s+document)[:\s]+([A-Za-z][A-Za-z\s]{1,30})/im,
    'identity_document_type');
  if (docType) fields.push(docType);

  // issue_date
  const issue = tryLabeledMatch(text,
    /(?:date\s+of\s+issue|issue\s+date|issued(?:\s+on)?)[:\s.]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'issue_date');
  if (issue) {
    issue.normalized_value = normaliseDate(issue.candidate_value ?? '');
    fields.push(issue);
  }

  // expiry_date
  const expiry = tryLabeledMatch(text,
    /(?:date\s+of\s+expir(?:y|ation)|expir(?:y|ation)\s+date|valid\s+until|valid\s+thru|expires?(?:\s+on)?)[:\s.]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'expiry_date');
  if (expiry) {
    expiry.normalized_value = normaliseDate(expiry.candidate_value ?? '');
    fields.push(expiry);
  }

  return fields;
}

function extractAddressProofFields(text: string): CandidateField[] {
  const fields: CandidateField[] = [];

  // full_name — most specific label first; "Name" last to avoid false matches
  // on lines like "Issuer Name:" that contain "Name" as a suffix.
  const name = extractLabeledValue(text, ['Full Name', 'Name']);
  if (name) {
    fields.push({
      field_name:       'full_name',
      candidate_value:  name.value,
      normalized_value: null,
      confidence:       CONF_LABELED,
      source_page:      null,
      source_snippet:   name.snippetText,
    });
  }

  // address — anchored to its own line, so "Residential Address Confirmation"
  // (a heading with no colon) is never accidentally matched.
  const addr = extractLabeledValue(text, ['Address', 'Residential Address', 'Mailing Address']);
  if (addr) {
    fields.push({
      field_name:       'address',
      candidate_value:  addr.value.slice(0, 200),
      normalized_value: null,
      confidence:       CONF_LABELED,
      source_page:      null,
      source_snippet:   addr.snippetText,
    });
  }

  // document_date — "Document Date" added; "Date" kept last as a broad fallback.
  const docDate = extractLabeledValue(text, ['Document Date', 'Statement Date', 'Date']);
  if (docDate) {
    fields.push({
      field_name:       'document_date',
      candidate_value:  docDate.value,
      normalized_value: normaliseDate(docDate.value),
      confidence:       CONF_LABELED,
      source_page:      null,
      source_snippet:   docDate.snippetText,
    });
  }

  // issuer_name — explicit labeled match replaces the previous CONF_LOOSE
  // ALL-CAPS heuristic that matched the document heading instead of the label.
  const issuer = extractLabeledValue(text, ['Issuer Name', 'Issuer', 'Provider']);
  if (issuer) {
    fields.push({
      field_name:       'issuer_name',
      candidate_value:  issuer.value,
      normalized_value: null,
      confidence:       CONF_LABELED,
      source_page:      null,
      source_snippet:   issuer.snippetText,
    });
  }

  return fields;
}

function extractBankStatementFields(text: string): CandidateField[] {
  const fields: CandidateField[] = [];

  // account_holder_name
  const holder = tryLabeledMatch(text,
    /(?:account\s+(?:name|holder)|name\s+of\s+account\s+holder)[:\s]+([A-Za-z][A-Za-z\s\-\.]{2,59})/im,
    'account_holder_name');
  if (holder) fields.push(holder);

  // bank_name — labeled or well-known bank names
  const bankLabeled = tryLabeledMatch(text,
    /(?:bank(?:\s+name)?|financial\s+institution)[:\s]+([A-Za-z][A-Za-z\s&\-\.]{3,60})/im,
    'bank_name');
  if (bankLabeled) {
    fields.push(bankLabeled);
  } else {
    const knownBanks = /\b(HSBC|Hang\s+Seng|Standard\s+Chartered|Bank\s+of\s+China|DBS|Citibank|BEA|OCBC|Wing\s+Lung|CMB(?:C)?|JPMorgan|Barclays|Deutsche\s+Bank)\b/i;
    const bm = knownBanks.exec(text);
    if (bm) {
      fields.push({
        field_name: 'bank_name',
        candidate_value: clean(bm[1]),
        normalized_value: null,
        confidence: CONF_CONTEXT,
        source_page: null,
        source_snippet: snippet(text, bm),
      });
    }
  }

  // account_number_masked — look for account number patterns, always mask
  const acctNum = tryLabeledMatch(text,
    /(?:account\s+(?:number|no\.?)|a\/c\s+(?:number|no\.?))[:\s]+([0-9\-\s]{6,25})/im,
    'account_number_masked');
  if (acctNum && acctNum.candidate_value) {
    // Mask for candidate (normalized shows masked form)
    acctNum.normalized_value = maskMiddle(acctNum.candidate_value.replace(/\s/g,''));
    fields.push(acctNum);
  }

  // statement_date
  const stmtDate = tryLabeledMatch(text,
    /(?:statement\s+date|as\s+(?:at|of))[:\s]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'statement_date');
  if (stmtDate) {
    stmtDate.normalized_value = normaliseDate(stmtDate.candidate_value ?? '');
    fields.push(stmtDate);
  }

  // statement_period_start
  const periodFrom = tryLabeledMatch(text,
    /(?:period\s+from|from|statement\s+period)[:\s]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4})/im,
    'statement_period_start');
  if (periodFrom) {
    periodFrom.normalized_value = normaliseDate(periodFrom.candidate_value ?? '');
    fields.push(periodFrom);
  }

  // statement_period_end
  const periodTo = tryLabeledMatch(text,
    /(?:to|through|period\s+end|end\s+date)[:\s]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4})/im,
    'statement_period_end');
  if (periodTo) {
    periodTo.normalized_value = normaliseDate(periodTo.candidate_value ?? '');
    fields.push(periodTo);
  }

  // closing_balance — label-bound extraction.
  // Conservative: only accepted after an explicit balance label.
  // Do not capture arbitrary numbers; erroneous amounts must not silently
  // create monetary PI evidence facts.
  const closingBalance = tryLabeledMatch(text,
    /(?:closing\s+balance|end(?:ing)?\s+balance|balance\s+(?:c\/f|carried\s+forward|b\/d\b)|available\s+balance)[:\s]+([0-9][0-9,\s]*(?:\.[0-9]+)?)/im,
    'closing_balance');
  if (closingBalance) {
    // Strip commas and spaces from numeric string for normalized_value
    closingBalance.normalized_value = closingBalance.candidate_value
      ? closingBalance.candidate_value.replace(/[,\s]/g, '')
      : null;
    fields.push(closingBalance);
  }

  // currency
  const ccy = tryLabeledMatch(text,
    /(?:currency|ccy)[:\s]+([A-Z]{3})/im,
    'currency');
  if (ccy) {
    fields.push(ccy);
  } else {
    // Heuristic: look for 3-letter currency code in context
    const ccyHeuristic = /\b(USD|HKD|EUR|GBP|JPY|CNY|CHF|AUD|SGD|CAD)\b/.exec(text);
    if (ccyHeuristic) {
      fields.push({
        field_name: 'currency',
        candidate_value: ccyHeuristic[1],
        normalized_value: null,
        confidence: CONF_CONTEXT,
        source_page: null,
        source_snippet: snippet(text, ccyHeuristic),
      });
    }
  }

  return fields;
}

/**
 * Portfolio Statement extractor.
 *
 * Extracts portfolio_value and valuation_date using conservative label-bound
 * patterns. Does NOT substitute total_assets for portfolio_value — they are
 * distinct PI evidence types.
 *
 * Companion field: currency (used with portfolio_value in PI triplet mapping).
 */
function extractPortfolioStatementFields(text: string): CandidateField[] {
  const fields: CandidateField[] = [];

  // portfolio_value — label-bound; accepts numeric with optional commas
  // Helper mirrors extractFinancialStatementFields inner tryAmount pattern
  function tryAmountAfterLabel(label: RegExp, fieldName: string): CandidateField | null {
    const m = label.exec(text);
    if (!m) return null;
    const afterLabel = text.slice(m.index + m[0].length, m.index + m[0].length + 120);
    const amountMatch = /([0-9][0-9,\s]*(?:\.[0-9]+)?)/.exec(afterLabel);
    if (!amountMatch) return null;
    const rawAmount = clean(amountMatch[1]);
    if (!rawAmount || rawAmount.length < 2) return null;
    return {
      field_name: fieldName,
      candidate_value: rawAmount,
      normalized_value: null,
      confidence: CONF_LABELED,
      source_page: null,
      source_snippet: snippet(text, m, 150),
    };
  }

  const portfolioValue = tryAmountAfterLabel(
    /(?:portfolio\s+(?:value|total|market\s+value)|total\s+portfolio(?:\s+value)?|net\s+portfolio\s+value|market\s+value\s+of\s+portfolio)/im,
    'portfolio_value',
  );
  if (portfolioValue) fields.push(portfolioValue);

  // valuation_date
  const valuationDate = tryLabeledMatch(text,
    /(?:valuation\s+date|portfolio\s+date|as\s+(?:at|of)|date\s+of\s+valuation)[:\s]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'valuation_date');
  if (valuationDate) {
    valuationDate.normalized_value = normaliseDate(valuationDate.candidate_value ?? '');
    fields.push(valuationDate);
  }

  // currency — labeled first, then heuristic
  const ccyLabeled = tryLabeledMatch(text,
    /(?:currency|ccy)[:\s]+([A-Z]{3})/im,
    'currency');
  if (ccyLabeled) {
    fields.push(ccyLabeled);
  } else {
    const ccyContext = tryContextMatch(
      text,
      /\b(USD|HKD|EUR|GBP|JPY|CNY|CHF|AUD|SGD|CAD)\b/,
      'currency',
      CONF_CONTEXT,
    );
    if (ccyContext) fields.push(ccyContext);
  }

  // entity_name — broad heuristic for portfolio manager / account holder name
  const entity = tryContextMatch(text,
    /^([A-Z][A-Za-z\s&\.\-\(\)]{5,80}(?:Ltd|Limited|Inc|Corp|Fund|L\.?P\.?|LLC|LLP)?\.?)\s*$/m,
    'entity_name', CONF_LOOSE);
  if (entity) fields.push(entity);

  return fields;
}

function extractFinancialStatementFields(text: string): CandidateField[] {
  const fields: CandidateField[] = [];

  // entity_name — first substantial company name line
  const entity = tryContextMatch(text,
    /^([A-Z][A-Za-z\s&\.\-\(\)]{5,80}(?:Ltd|Limited|Inc|Corp|Fund|L\.?P\.?|LLC|LLP)?\.?)\s*$/m,
    'entity_name', CONF_LOOSE);
  if (entity) fields.push(entity);

  // financial_year_end
  const yearEnd = tryLabeledMatch(text,
    /(?:year\s+ended?|year\s+ending|fiscal\s+year|for\s+the\s+year\s+ended?)[:\s]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'financial_year_end');
  if (yearEnd) {
    yearEnd.normalized_value = normaliseDate(yearEnd.candidate_value ?? '');
    fields.push(yearEnd);
  }

  // Monetary values — labeled amounts
  function tryAmount(label: RegExp, fieldName: string): CandidateField | null {
    const m = label.exec(text);
    if (!m) return null;
    // Look for the amount on the same or next line
    const afterLabel = text.slice(m.index + m[0].length, m.index + m[0].length + 100);
    const amountMatch = /([0-9,\s]{3,25})/.exec(afterLabel);
    if (!amountMatch) return null;
    const rawAmount = clean(amountMatch[1]);
    if (!rawAmount || rawAmount.length < 2) return null;
    return {
      field_name: fieldName,
      candidate_value: rawAmount,
      normalized_value: null,
      confidence: CONF_LABELED,
      source_page: null,
      source_snippet: snippet(text, m, 150),
    };
  }

  const totalAssets = tryAmount(/total\s+assets?/im, 'total_assets');
  if (totalAssets) fields.push(totalAssets);

  const totalLiab = tryAmount(/total\s+liabilit(?:y|ies)/im, 'total_liabilities');
  if (totalLiab) fields.push(totalLiab);

  const netAssets = tryAmount(/net\s+(?:assets?|worth)/im, 'net_assets');
  if (netAssets) fields.push(netAssets);

  // currency
  const ccy = tryContextMatch(text,
    /\b(USD|HKD|EUR|GBP|JPY|CNY|CHF|AUD|SGD|CAD)\b/,
    'currency', CONF_CONTEXT);
  if (ccy) fields.push(ccy);

  return fields;
}

function extractGenericFields(text: string): CandidateField[] {
  // For Other / Portfolio Statement / Corporate Document / Source of Wealth / Source of Funds:
  // Only extract obvious, deterministic candidates. Do not invent KYC values.
  const fields: CandidateField[] = [];

  // Try a date (any labeled date)
  const anyDate = tryLabeledMatch(text,
    /(?:date|as\s+(?:at|of))[:\s]+(\d{1,2}[\s\/\-\.]\w+[\s\/\-\.]\d{2,4}|\d{4}-\d{2}-\d{2})/im,
    'document_date');
  if (anyDate) {
    anyDate.normalized_value = normaliseDate(anyDate.candidate_value ?? '');
    fields.push(anyDate);
  }

  return fields;
}

// ─────────────────────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Extract structured candidate fields from extracted PDF text.
 *
 * Called ONLY for EXTRACTED status — not for OCR_REQUIRED or FAILED.
 *
 * @param extractedText  — raw text from extractFromBuffer (NEVER log this)
 * @param documentType   — validated document type from public.documents
 * @returns              array of CandidateField (may be empty if no patterns match)
 */
export function extractCandidateFields(
  extractedText: string,
  documentType: DocumentType
): CandidateField[] {
  // Normalise text: collapse runs of whitespace into single spaces for matching
  const text = extractedText;

  switch (documentType) {
    case 'Identity Document':
      return extractIdentityDocumentFields(text);

    case 'Address Proof':
      return extractAddressProofFields(text);

    case 'Bank Statement':
      return extractBankStatementFields(text);

    case 'Portfolio Statement':
      return extractPortfolioStatementFields(text);

    case 'Financial Statement':
      return extractFinancialStatementFields(text);

    case 'Source of Wealth':
    case 'Source of Funds':
      return extractFinancialStatementFields(text);

    case 'Corporate Document':
    case 'Subscription Document':
    case 'Other':
    default:
      return extractGenericFields(text);
  }
}
