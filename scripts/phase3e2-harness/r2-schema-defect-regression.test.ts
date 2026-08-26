/**
 * Task #58R1 — schema-defect regression guard. Task #58 shipped live
 * transport code against column/table names that Task #59's independent
 * review and Task #60's canonical contract closure proved never existed in
 * the applied migrations (`cpi_assessments.status`, `case_audit_log`,
 * `profiles.primary_role`/`additional_roles`, a bare `supersedeRpc` config
 * hook). This test greps the live-transport source files directly (not
 * their behavior) so a future edit that silently reintroduces one of these
 * exact defects fails immediately and by name, rather than waiting to be
 * caught by chance in an unrelated behavioral test.
 *
 * This is a static regression guard, not a schema validator: it cannot prove
 * the *current* column names are correct (that requires either live DDL
 * access or grepping the migration files themselves, which
 * phase3e2_task58R1_schema_evidence_repair.txt does separately) -- only that
 * the specific, previously-shipped-and-caught defects have not come back.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

let checks = 0;
const expect = (ok: boolean, message: string): void => {
  checks += 1;
  if (!ok) throw new Error(message);
};

const HARNESS_DIR = join(__dirname);

const LIVE_TRANSPORT_FILES = [
  "r2-live-g-transport.ts",
  "r2-live-fixture-transport.ts",
  "r2-live-auth-transport.ts",
  "r2-live-composition.ts",
  "r2-auxiliary-fixture-manifest.ts",
];

interface ForbiddenPattern {
  readonly description: string;
  readonly pattern: RegExp;
  /** Files where this pattern is expected to legitimately appear (e.g. in a comment documenting the history), matched by substring. */
  readonly allowInFilesContaining?: readonly string[];
}

const FORBIDDEN_PATTERNS: readonly ForbiddenPattern[] = [
  { description: "cpi_assessments.status (no such column; use review_date / superseded_at)", pattern: /cpi_assessments\s+SET\s+status|SELECT\s+status\s+FROM\s+cpi_assessments|status\s+FROM\s+cpi_assessments\s+WHERE/i },
  { description: "case_audit_log (real table is audit_events)", pattern: /case_audit_log/ },
  { description: "profiles.primary_role column reference (real column is profiles.role)", pattern: /profiles[^\n]{0,40}primary_role|primary_role[^\n]{0,40}profiles/ },
  { description: "profiles.additional_roles column reference (real table is profile_additional_roles)", pattern: /profiles[^\n]{0,40}additional_roles(?!\s*:)/ },
  { description: "a supersedeRpc configuration hook (writeSupersession is self-contained; the RPC's firm-wide re-lookup made a shared hook unsafe here)", pattern: /supersedeRpc/ },
  { description: "SELECT ... FROM cases WHERE ... status (cases.status is real, but assessments are never gated off it here)", pattern: /cpi_assessments\.status/ },
];

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

async function main(): Promise<void> {
  for (const file of LIVE_TRANSPORT_FILES) {
    const fullPath = join(HARNESS_DIR, file);
    const raw = readFileSync(fullPath, "utf8");
    const codeOnly = stripComments(raw);
    for (const forbidden of FORBIDDEN_PATTERNS) {
      if (forbidden.allowInFilesContaining?.some((needle) => file.includes(needle))) continue;
      const match = codeOnly.match(forbidden.pattern);
      expect(!match, `${file} must not reintroduce the schema defect "${forbidden.description}" -- matched near: ${match ? codeOnly.slice(Math.max(0, (match.index ?? 0) - 40), (match.index ?? 0) + 60).replace(/\s+/g, " ") : ""}`);
    }
  }

  // Positive checks: the canonical replacements must actually be present
  // somewhere in the live G transport, so this isn't just an absence check.
  const gTransportSource = readFileSync(join(HARNESS_DIR, "r2-live-g-transport.ts"), "utf8");
  expect(gTransportSource.includes("review_date"), "r2-live-g-transport.ts must reference cpi_assessments.review_date (the real G1 lock-probe column)");
  expect(gTransportSource.includes("superseded_at") && gTransportSource.includes("superseded_by"), "r2-live-g-transport.ts must reference cpi_assessments.superseded_at/superseded_by (the real G2 supersession columns)");
  expect(gTransportSource.includes("audit_events"), "r2-live-g-transport.ts must reference the real audit_events table, not case_audit_log");
  expect(gTransportSource.includes("resource_id"), "r2-live-g-transport.ts must reference security_events.resource_id, the real column");

  const authTransportSource = readFileSync(join(HARNESS_DIR, "r2-live-auth-transport.ts"), "utf8");
  expect(authTransportSource.includes("profile_additional_roles"), "r2-live-auth-transport.ts must query the real profile_additional_roles table for additional role grants");
  expect(/revoked_at/.test(authTransportSource), "r2-live-auth-transport.ts must filter profile_additional_roles by revoked_at (only active grants count)");

  console.log(`r2-schema-defect-regression.test.ts: ${checks} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
