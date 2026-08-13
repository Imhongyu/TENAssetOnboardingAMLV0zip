'use client';
/**
 * CaseViewedLogger — client component that fires a CASE_VIEWED security event
 * exactly once per genuine case workspace mount.
 *
 * WHY A CLIENT COMPONENT?
 * ───────────────────────
 * Next.js App Router Server Components run on prefetch requests (e.g. when a
 * user hovers a link) as well as on genuine navigations. Logging CASE_VIEWED
 * inside the Server Component would produce audit records for prefetches that
 * never represent a real user opening the case.
 *
 * A useEffect in a Client Component runs only in the browser, only after the
 * component has actually painted — never on a server-side prefetch render.
 * This is the correct signal for "the case workspace is genuinely displayed".
 *
 * DUPLICATE PREVENTION
 * ─────────────────────
 * A ref guards against the effect running more than once. React Strict Mode
 * double-invokes effects in development; the ref suppresses the second call.
 * In production, the empty dependency array already ensures single execution,
 * but the ref makes the guarantee explicit and Strict Mode-safe.
 *
 * TRUST BOUNDARY
 * ──────────────
 * This component supplies only caseId to the Server Action. It does NOT
 * supply case_number, firm_id, user identity, or any audit metadata —
 * all of those are derived server-side inside logCaseViewedAction after
 * independent auth, profile, AAL2, and case ownership verification.
 *
 * caseId is supplied by the server-rendered parent page, not from URL
 * parsing or user input in this component.
 */

import { useEffect, useRef } from 'react';
import { logCaseViewedAction } from '@/app/(app)/cases/[id]/actions';

interface CaseViewedLoggerProps {
  /** UUID of the case — provided by the server-rendered parent page */
  caseId: string;
}

export function CaseViewedLogger({ caseId }: CaseViewedLoggerProps) {
  const hasFired = useRef(false);

  useEffect(() => {
    // Guard: only fire once per mount, even in React Strict Mode (which
    // double-invokes effects in development to surface side-effect bugs).
    if (hasFired.current) return;
    hasFired.current = true;

    logCaseViewedAction(caseId).catch((err) => {
      // Non-fatal: logging failure must not interrupt case workspace display.
      console.error('[CaseViewedLogger] logCaseViewedAction threw unexpectedly:', err);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // empty deps: run once on mount only

  // Renders nothing — this component exists solely for the side effect.
  return null;
}
