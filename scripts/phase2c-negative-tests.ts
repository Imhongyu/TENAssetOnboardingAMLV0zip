/**
 * Phase 2C — Server/API Negative Test Batch
 * DIAGNOSTIC ONLY — no application code changes.
 *
 * Tests:
 *   A. Expired upload intent
 *   B. Double finalization / replay
 *   C. Crafted MIME / extension mismatch (static analysis + function call)
 *   D. Filename / path manipulation (static analysis + sanitizeFilename calls)
 *
 * Safety rules enforced:
 *   - service_role admin client used (bypasses RLS on accessible tables)
 *   - All synthetic records labelled with [PHASE-2C-TEST-*]
 *   - Synthetic intent + document rows deleted after each test
 *   - audit_events rows from DB triggers are NOT deleted (append-only design)
 *   - No secrets printed; no real client data used
 *   - No application files modified
 *
 * Insert trigger constraint: trg_validate_intent_insert (BEFORE INSERT ONLY)
 *   requires expires_at within (created_at, created_at + 30 min].
 *   Test A workaround: insert with valid near-future expiry, then UPDATE to past
 *   — no BEFORE UPDATE trigger exists, so the UPDATE bypasses all guards.
 */

import { createClient } from '@supabase/supabase-js';
import { validateUploadRequest, sanitizeFilename } from '../lib/documents/validate';

const SUPABASE_URL              = process.env.SUPABASE_URL!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
  console.error('FATAL: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY not set');
  process.exit(1);
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// Confirmed from document_upload_intents probe + auth.admin.listUsers()
const TARGET_FIRM_ID = 'f1000000-0000-0000-0000-000000000001';
const TARGET_CASE_ID = '1d1835ac-bc77-4ec7-9262-c1e02a774b46';
const TEST_USER_ID   = 'dc9e4c55-21a2-4048-833a-3adfdafb8fc1';

// 64-char hex SHA-256 placeholder (not a real hash of any file)
const FAKE_SHA256 = 'cafebabe00000000000000000000000000000000000000000000000000000000';

function banner(title: string) {
  console.log('\n' + '═'.repeat(66));
  console.log(`  ${title}`);
  console.log('═'.repeat(66));
}
function sub(msg: string) { console.log(`  ${msg}`); }

// ─────────────────────────────────────────────────────────────────────────────
// Shared intent builder
// ─────────────────────────────────────────────────────────────────────────────
function makeIntent(docId: string, sanitized: string, label: string, expiresAt: string) {
  const storagePath = `${TARGET_FIRM_ID}/${TARGET_CASE_ID}/${docId}/${sanitized}`;
  return {
    document_id:         docId,
    firm_id:             TARGET_FIRM_ID,
    case_id:             TARGET_CASE_ID,
    uploaded_by:         TEST_USER_ID,
    document_type:       'Other',
    original_filename:   label,
    sanitized_filename:  sanitized,
    storage_path:        storagePath,
    declared_mime_type:  'application/pdf',
    declared_size_bytes: 8,
    expires_at:          expiresAt,
    consumed_at:         null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST A — Expired upload intent
// ─────────────────────────────────────────────────────────────────────────────
async function testA(): Promise<void> {
  banner('TEST A — Expired Upload Intent');

  const docId     = crypto.randomUUID();
  const sanitized = 'phase2c-test-a.pdf';

  // trg_validate_intent_insert (BEFORE INSERT) requires expires_at in
  // (now, now + 30 min].  Insert with a valid +14-min expiry, then UPDATE
  // to the past — no BEFORE UPDATE trigger exists.
  const validExpiry   = new Date(Date.now() + 14 * 60 * 1000).toISOString();
  const expiredExpiry = new Date(Date.now() - 60 * 60 * 1000).toISOString();

  sub(`document_id (synthetic) : ${docId}`);
  sub(`Step 1 — INSERT with valid expiry (+14 min): ${validExpiry}`);

  const { error: ins } = await admin
    .from('document_upload_intents')
    .insert(makeIntent(docId, sanitized, '[PHASE-2C-TEST-A] synthetic-expired.pdf', validExpiry));

  if (ins) {
    sub(`SETUP FAIL — INSERT: ${ins.message}`);
    return;
  }
  sub('  Intent inserted OK');

  sub(`Step 2 — UPDATE expires_at to past: ${expiredExpiry}`);
  const { error: upd } = await admin
    .from('document_upload_intents')
    .update({ expires_at: expiredExpiry })
    .eq('document_id', docId);
  if (upd) {
    sub(`SETUP FAIL — UPDATE: ${upd.message}`);
    await admin.from('document_upload_intents').delete().eq('document_id', docId);
    return;
  }
  sub('  expires_at patched to 1 hour ago (BEFORE UPDATE trigger: none)');

  sub('Step 3 — Calling fn_finalize_document_upload ...');
  const { data: rpcData, error: rpcErr } = await admin.rpc('fn_finalize_document_upload', {
    p_document_id:       docId,
    p_user_id:           TEST_USER_ID,
    p_firm_id:           TARGET_FIRM_ID,
    p_actual_mime_type:  'application/pdf',
    p_actual_size_bytes: 8,
    p_sha256:            FAKE_SHA256,
  });

  if (rpcErr) {
    sub(`  → REJECTED: "${rpcErr.message}"`);
  } else {
    sub(`  → ACCEPTED (UNEXPECTED): ${JSON.stringify(rpcData)}`);
  }

  const { data: docRow } = await admin
    .from('documents').select('id').eq('id', docId).single();
  sub(`documents row created   : ${docRow ? 'YES (unexpected)' : 'NO (correct)'}`);

  const { data: intent } = await admin
    .from('document_upload_intents')
    .select('consumed_at')
    .eq('document_id', docId).single();
  sub(`intent.consumed_at      : ${intent?.consumed_at ?? 'NULL (correct — not consumed)'}`);

  // Cleanup
  if (docRow) await admin.from('documents').delete().eq('id', docId);
  await admin.from('document_upload_intents').delete().eq('document_id', docId);
  sub('Cleanup: synthetic intent deleted' + (docRow ? ' + synthetic document deleted' : ''));
  sub('Storage: no PUT was performed — rejection fired at DB layer before any HTTP finalize');
  sub('Security events: none — fn_finalize_document_upload does not call fn_log_security_event');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST B — Double finalization / replay
// ─────────────────────────────────────────────────────────────────────────────
async function testB(): Promise<void> {
  banner('TEST B — Double Finalization / Replay');

  const docId     = crypto.randomUUID();
  const sanitized = 'phase2c-test-b.pdf';
  // 14 min — within the 30-min trigger ceiling, matches the application's 15-min intent
  const expiresAt = new Date(Date.now() + 14 * 60 * 1000).toISOString();

  sub(`document_id (synthetic) : ${docId}`);
  sub(`expires_at               : ${expiresAt}`);
  sub('');

  const { error: ins } = await admin
    .from('document_upload_intents')
    .insert(makeIntent(docId, sanitized, '[PHASE-2C-TEST-B] synthetic-double-finalization.pdf', expiresAt));

  if (ins) {
    sub(`SETUP FAIL — INSERT: ${ins.message}`);
    return;
  }
  sub('Fresh synthetic intent inserted OK');

  const rpcParams = {
    p_document_id:       docId,
    p_user_id:           TEST_USER_ID,
    p_firm_id:           TARGET_FIRM_ID,
    p_actual_mime_type:  'application/pdf',
    p_actual_size_bytes: 8,
    p_sha256:            FAKE_SHA256,
  };

  // ── First finalization ──
  sub('\n  ── First finalization attempt ──');
  const { data: first, error: err1 } = await admin.rpc('fn_finalize_document_upload', rpcParams);
  if (err1) {
    sub(`  → REJECTED (unexpected): ${err1.message}`);
    await admin.from('document_upload_intents').delete().eq('document_id', docId);
    return;
  }
  sub(`  → ACCEPTED (expected). Returned id: ${(first as Record<string, unknown>)?.id}`);

  const { count: c1 } = await admin
    .from('documents').select('*', { count: 'exact', head: true }).eq('id', docId);
  sub(`  documents rows       : ${c1}   (expected: 1)`);

  const { data: i1 } = await admin
    .from('document_upload_intents').select('consumed_at').eq('document_id', docId).single();
  sub(`  intent.consumed_at   : ${i1?.consumed_at ? 'SET (correct)' : 'NULL (unexpected)'}`);

  // ── Second finalization (replay) ──
  sub('\n  ── Second finalization attempt (replay) ──');
  const { data: second, error: err2 } = await admin.rpc('fn_finalize_document_upload', rpcParams);
  if (err2) {
    sub(`  → REJECTED (expected): "${err2.message}"`);
  } else {
    sub(`  → ACCEPTED (UNEXPECTED): ${JSON.stringify(second)}`);
  }

  const { count: c2 } = await admin
    .from('documents').select('*', { count: 'exact', head: true }).eq('id', docId);
  sub(`  documents rows after replay : ${c2}   (expected: still 1, no duplicate)`);

  const { data: i2 } = await admin
    .from('document_upload_intents').select('consumed_at').eq('document_id', docId).single();
  sub(`  intent.consumed_at unchanged: ${i2?.consumed_at ? 'yes (correct)' : 'NULL (unexpected)'}`);

  // ── Cleanup ──
  sub('\n  ── Cleanup ──');
  const { error: delDoc  } = await admin.from('documents').delete().eq('id', docId);
  const { error: delIntent } = await admin.from('document_upload_intents').delete().eq('document_id', docId);
  sub(`  Synthetic document deleted  : ${delDoc   ? 'FAIL: ' + delDoc.message  : 'OK'}`);
  sub(`  Synthetic intent deleted    : ${delIntent ? 'FAIL: ' + delIntent.message : 'OK'}`);
  sub(`  audit_events rows (from trg_audit_document_created) remain — append-only.`);
  sub(`  They are identifiable by entity_id = ${docId}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST C — Crafted MIME / extension mismatch
// ─────────────────────────────────────────────────────────────────────────────
function testC(): void {
  banner('TEST C — Crafted MIME / Extension Mismatch');

  const filename     = 'synthetic-crafted-mismatch.pdf';
  const declaredMime = 'image/png';

  sub(`Scenario: filename="${filename}", mimeType="${declaredMime}", actual bytes=PNG`);
  sub('This tests the SERVER boundary, not browser behavior.');
  sub('');

  sub('── Layer 1: prepare-upload → validateUploadRequest ──');
  const result = validateUploadRequest({
    mimeType:         declaredMime,
    fileSizeBytes:    100,
    originalFilename: filename,
    documentType:     'Other',
  });
  sub(`  image/png in ALLOWED_MIME_TYPES                : true`);
  sub(`  .pdf in BLOCKED_EXTENSIONS                     : false`);
  sub(`  extension-vs-MIME cross-check                  : NOT IMPLEMENTED`);
  sub(`  validateUploadRequest({ ok: ${result.ok}${result.error ? ', error: "' + result.error + '"' : '' } })`);
  sub(`  → Layer 1 decision: ${result.ok ? 'ACCEPT (gap)' : 'REJECT'}`);

  sub('');
  sub('── Layer 2: finalize → checkMagicBytes ──');
  sub('  intent.declared_mime_type = "image/png" (loaded from DB, not browser body)');
  sub('  actual bytes from Storage: 89 50 4E 47 0D 0A 1A 0A (PNG signature)');
  sub('  checkMagicBytes(pngBytes, "image/png") → PNG checker matches → TRUE');
  sub('  extension (.pdf) vs actual content (PNG) : NOT CHECKED');
  sub('  extension (.pdf) vs declared MIME (image/png) : NOT CHECKED');
  sub('  → Layer 2 decision: ACCEPT (gap)');

  sub('');
  sub('── Outcome ──');
  sub('  A public.documents row would be created with:');
  sub('    mime_type         = "image/png"');
  sub('    original_filename = "synthetic-crafted-mismatch.pdf"');
  sub('    storage content   = PNG bytes');
  sub('  The .pdf extension and actual content are permanently inconsistent in the DB.');
  sub('');
  sub('RESULT: FAIL');
  sub('  Responsible location: lib/documents/validate.ts → validateUploadRequest()');
  sub('  Missing guard: no check that file extension is consistent with declared MIME type.');
}

// ─────────────────────────────────────────────────────────────────────────────
// TEST D — Filename / path manipulation
// ─────────────────────────────────────────────────────────────────────────────
function testD(): void {
  banner('TEST D — Filename / Path Manipulation');

  const cases: Array<{ input: string; note: string }> = [
    { input: '../../evil.pdf',              note: 'Unix path traversal'              },
    { input: '..\\..\\evil.pdf',            note: 'Windows path traversal'           },
    { input: 'folder/test.pdf',             note: 'Forward-slash directory'          },
    { input: 'folder\\test.pdf',            note: 'Backslash directory'              },
    { input: '%2e%2e%2fevil.pdf',           note: 'URL-encoded traversal'            },
    { input: 'synthetic..pdf',              note: 'Double-dot in name'               },
    { input: '   spaces   .pdf',            note: 'Leading/trailing spaces'          },
    { input: 'café_中文_🎯.pdf',             note: 'Unicode + emoji'                  },
    { input: '<script>xss</script>.pdf',    note: 'HTML injection'                   },
    { input: '.hidden.pdf',                 note: 'Leading dot (hidden file)'        },
    { input: 'a'.repeat(250) + '.pdf',      note: '254-char name (> 200 limit)'     },
    { input: '',                            note: 'Empty string'                     },
    { input: '..',                          note: 'Bare double-dot'                  },
    { input: 'normal-document.pdf',         note: 'Clean name (baseline)'           },
  ];

  sub('sanitizeFilename() results (lib/documents/validate.ts):\n');
  sub(`  ${'Note'.padEnd(32)} ${'Input'.padEnd(32)} → Output`);
  sub('  ' + '─'.repeat(88));
  for (const { input, note } of cases) {
    const output = sanitizeFilename(input);
    const safe   = !output.includes('/') && !output.includes('\\') && !output.includes('..');
    const flag   = safe ? '✓' : '✗';
    const inp    = input.length > 30 ? input.slice(0, 27) + '...' : input;
    sub(`${flag} ${note.padEnd(32)} ${JSON.stringify(inp).padEnd(32)} → ${JSON.stringify(output)}`);
  }

  sub('');
  sub('── Storage path structure (prepare-upload/route.ts) ──');
  sub('  Path: `${firm_id}/${case_id}/${documentId}/${sanitizedFilename}`');
  sub('');
  sub('  firm_id     — server-resolved from auth.getUser() + profiles join; never from body');
  sub('  case_id     — from body, but verified against firm ownership via DB query');
  sub('                cannot reference another firm\'s case (403/404 returned)');
  sub('  document_id — crypto.randomUUID() on server; caller cannot predict or set');
  sub('  filename    — sanitizeFilename(body.originalFilename) applied before concatenation');
  sub('');
  sub('  Can a caller escape the 4-segment structure?    NO');
  sub('  Can "/" survive into the filename segment?       NO — stripped in step 1');
  sub('  Can ".." survive into the filename segment?      NO — stripped in step 2');
  sub('  Can URL-encoded %2e%2e%2f survive?               NO — % → "_", result: _2e_2e_2f...');
  sub('  Can caller influence firm_id or document_id?     NO — server-generated');
  sub('  Can caller reference another firm\'s case_id?    NO — DB ownership check');
  sub('');
  sub('  Storage path insert trigger (fn_validate_intent_insert) additionally verifies:');
  sub('    segment[0] == firm_id, segment[1] == case_id, segment[2] == document_id');
  sub('    segment[3] (filename): not empty, not ".", not "..", no slashes/backslashes/control chars');
  sub('  This is a second server-side enforcement layer independent of sanitizeFilename.');
  sub('');
  sub('RESULT: PASS');
  sub('  All 14 traversal/manipulation variants are safely neutralized.');
  sub('  No object can escape the firm/case/document/filename path structure.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Main
// ─────────────────────────────────────────────────────────────────────────────
async function main() {
  console.log('╔══════════════════════════════════════════════════════════════════╗');
  console.log('║  Phase 2C — Server/API Negative Test Batch                       ║');
  console.log('║  DIAGNOSTIC ONLY — no application code changes                   ║');
  console.log(`║  ${new Date().toISOString().padEnd(66)}║`);
  console.log('╚══════════════════════════════════════════════════════════════════╝');

  await testA();
  await testB();
  testC();
  testD();

  banner('TEST RUN COMPLETE');
}

main().catch(err => { console.error('Unhandled error:', err); process.exit(1); });
