/**
 * Smoke test — Address Proof field extraction (Phase 2B).
 *
 * Uses synthetic-only data. No real client PII. Not a production document.
 * Run with: npx tsx scripts/smoke-test-fields.ts
 */

import { extractCandidateFields } from '../lib/documents/fields';

const SYNTHETIC_TEXT = `SUPRACORTEX TEST UTILITIES LIMITED
Synthetic Residential Address Confirmation
SYNTHETIC TEST DOCUMENT - NO REAL CLIENT PERSONAL DATA
Full Name: Alex Demo
Address: Unit 1208, 88 Sample Road, Kowloon, Hong Kong
Document Date: 10 August 2026
Issuer Name: SupraCortex Test Utilities Limited
Reference: SYN-ADDR-0001
This synthetic notice is created solely to test secure document extraction and human verification in
the TEN Asset Account Opening / AML Assessment Workbench. The information above is fictional
and must not be used for any real onboarding, KYC, AML, suitability, professional investor,
banking, or regulatory purpose.
Document Type for test upload: Address Proof
SYNTHETIC / DUMMY DATA ONLY - PHASE 2B TEST FILE`;

const EXPECTED: Record<string, { value: string; confidence: number }> = {
  full_name:     { value: 'Alex Demo',                                        confidence: 0.85 },
  address:       { value: 'Unit 1208, 88 Sample Road, Kowloon, Hong Kong',    confidence: 0.85 },
  document_date: { value: '10 August 2026',                                   confidence: 0.85 },
  issuer_name:   { value: 'SupraCortex Test Utilities Limited',               confidence: 0.85 },
};

const fields = extractCandidateFields(SYNTHETIC_TEXT, 'Address Proof');

let passed = 0;
let failed = 0;

console.log('=== Address Proof field extraction smoke test ===\n');
console.log(`Fields returned: ${fields.length} (expected 4)\n`);

if (fields.length !== 4) {
  console.error(`FAIL: expected 4 fields, got ${fields.length}`);
  failed++;
}

for (const [fieldName, exp] of Object.entries(EXPECTED)) {
  const f = fields.find(x => x.field_name === fieldName);
  if (!f) {
    console.error(`FAIL [${fieldName}]: field missing from results`);
    failed++;
    continue;
  }
  const valueOk = f.candidate_value === exp.value;
  const confOk  = f.confidence === exp.confidence;
  if (valueOk && confOk) {
    console.log(`PASS [${fieldName}]`);
    console.log(`     value:      ${f.candidate_value}`);
    console.log(`     confidence: ${f.confidence}`);
    console.log(`     normalized: ${f.normalized_value ?? '(none)'}`);
    console.log(`     snippet:    ${f.source_snippet}`);
    passed++;
  } else {
    if (!valueOk) {
      console.error(`FAIL [${fieldName}] value mismatch:`);
      console.error(`     expected: ${JSON.stringify(exp.value)}`);
      console.error(`     got:      ${JSON.stringify(f.candidate_value)}`);
    }
    if (!confOk) {
      console.error(`FAIL [${fieldName}] confidence mismatch: expected ${exp.confidence}, got ${f.confidence}`);
    }
    failed++;
  }
  console.log('');
}

console.log(`\n=== Result: ${passed} passed, ${failed} failed ===`);
if (failed > 0) process.exit(1);
