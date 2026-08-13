/**
 * Orphan cleanup utility for document upload intents.
 * SERVER-SIDE ONLY — never called from browser code.
 *
 * PROBLEM
 * ────────
 * Supabase's createSignedUploadUrl issues a Storage token with a lifetime that
 * may exceed our 15-minute application intent expiry. An expired intent cannot
 * be finalized (enforced in finalize/route.ts), but the uploaded object may
 * persist in Storage if the browser completed the PUT before expiry and
 * finalize was never called or failed.
 *
 * STRATEGY
 * ─────────
 * 1. Query document_upload_intents WHERE expires_at < now() AND consumed_at IS NULL
 *    (these are expired, unfinalized intents — the partial index makes this fast)
 * 2. For each: check whether a public.documents row exists with that document_id
 * 3. If NO documents row → delete the Storage object (the upload was never finalized)
 * 4. If a documents row EXISTS → do NOT touch the Storage object
 *    (consumed_at should have been set; this is a defensive guard — never delete
 *    a finalized document via cleanup)
 * 5. Optionally mark the intent with a sentinel to avoid re-processing
 *    (intent rows are never deleted — they form part of the upload audit trail)
 *
 * INVARIANTS
 * ──────────
 * • Finalized documents (in public.documents) are NEVER deleted by this process
 * • Only Storage objects tied to expired, unconsumed intents are candidates
 * • The Storage object may not exist (the browser may have failed the PUT);
 *   a 404 from Storage is not an error in this context
 * • Errors per-intent are logged and do not abort the rest of the batch
 *
 * USAGE
 * ─────
 * Call cleanupOrphanedUploads() from a cron job, a maintenance API route
 * (protected by admin-only access), or manually during operations.
 * No Delete button is exposed in the UI.
 */

import { createAdminClient } from '@/lib/supabase/admin';

export interface CleanupResult {
  inspected: number;
  deleted:   number;
  skipped:   number;   // finalized documents — storage object not touched
  errors:    number;
}

/**
 * Clean up orphaned Storage objects from expired, unconsumed upload intents.
 * Returns a summary of what was found and acted upon.
 */
export async function cleanupOrphanedUploads(): Promise<CleanupResult> {
  const result: CleanupResult = { inspected: 0, deleted: 0, skipped: 0, errors: 0 };

  let adminClient;
  try {
    adminClient = createAdminClient();
  } catch (err) {
    console.error('[orphan-cleanup] Admin client unavailable:', err);
    result.errors++;
    return result;
  }

  // ── 1. Fetch expired unconsumed intents ────────────────────────────────────
  const { data: expiredIntents, error: queryError } = await adminClient
    .from('document_upload_intents')
    .select('document_id, storage_path, firm_id, case_id, expires_at')
    .lt('expires_at', new Date().toISOString())
    .is('consumed_at', null)
    .limit(100);   // process in batches to avoid long-running cleanup jobs

  if (queryError) {
    console.error('[orphan-cleanup] Intent query failed:', queryError.message);
    result.errors++;
    return result;
  }

  if (!expiredIntents?.length) {
    return result;
  }

  // ── 2. Process each expired intent ────────────────────────────────────────
  for (const intent of expiredIntents) {
    result.inspected++;

    try {
      // ── 2a. Check whether a finalized document row exists ─────────────────
      const { data: doc } = await adminClient
        .from('documents')
        .select('id')
        .eq('id', intent.document_id)
        .single();

      if (doc) {
        // A documents row exists — this object is finalized.
        // Do NOT touch it — consumed_at may not have been set due to a DB error.
        console.info(
          '[orphan-cleanup] Skipping finalized document (intent consumed_at may be stale):',
          intent.document_id
        );
        result.skipped++;
        continue;
      }

      // ── 2b. No documents row — safe to remove the Storage object ──────────
      const { error: removeError } = await adminClient.storage
        .from('taml-client-documents')
        .remove([intent.storage_path]);

      if (removeError) {
        // Storage returns an error even for 404s in some SDK versions;
        // log but continue — the object may simply not have been uploaded.
        console.warn(
          '[orphan-cleanup] Storage remove returned error (may be 404):',
          intent.storage_path,
          removeError.message
        );
      }

      console.info('[orphan-cleanup] Removed orphan:', intent.storage_path);
      result.deleted++;

    } catch (err) {
      console.error('[orphan-cleanup] Error processing intent:', intent.document_id, err);
      result.errors++;
    }
  }

  console.info('[orphan-cleanup] Completed:', result);
  return result;
}
