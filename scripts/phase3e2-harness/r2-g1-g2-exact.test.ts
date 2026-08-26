import { executeR2G1T0T8, executeR2G2T0T10 } from "./r2-concrete-production-adapter";
let checks = 0;
const expect = (ok: boolean, message: string): void => { checks += 1; if (!ok) throw new Error(message); };
async function rejects(run: () => Promise<void>, message: string): Promise<void> { try { await run(); } catch { checks += 1; return; } throw new Error(message); }
async function run(): Promise<void> {
  const g1: string[] = []; let n = 0;
  await executeR2G1T0T8(() => {
    const id = ++n === 1 ? "A" : "B";
    return { connectionId: id, begin: async () => { g1.push(`${id}.begin`); }, lockLockedAssessment: async () => { g1.push("A.lock"); },
      attemptConflictingUpdate: async () => { g1.push("B.block"); return "blocked-timeout" as const; }, assertNoWrite: async () => { g1.push("B.no-write"); },
      assertLockedRowUnchanged: async () => { g1.push("A.unchanged"); }, rollback: async () => { g1.push(`${id}.rollback`); } };
  }, { readT0: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, residueCount: 0 }),
    readT8: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, referentCount: 0, residueCount: 0 }) });
  expect(g1.join(",") === "A.begin,A.lock,B.begin,B.block,B.no-write,A.unchanged,A.rollback,B.rollback", "G1 timeline order differs.");
  await rejects(() => executeR2G1T0T8(() => ({ connectionId: "same", begin: async () => {}, lockLockedAssessment: async () => {}, attemptConflictingUpdate: async () => "blocked-timeout" as const, assertNoWrite: async () => {}, assertLockedRowUnchanged: async () => {}, rollback: async () => {} }), { readT0: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, residueCount: 0 }), readT8: async () => ({ unchanged: true, auditCount: 0, securityCount: 0, referentCount: 0, residueCount: 0 }) }), "G1 shared connection passed.");
  const g2: string[] = []; n = 0;
  await executeR2G2T0T10(() => {
    const id = ++n === 1 ? "A" : "B";
    return { connectionId: id, begin: async () => { g2.push(`${id}.begin`); }, writeSupersession: async () => { g2.push("A.write"); }, commit: async () => { g2.push("A.commit"); }, observeCommittedSupersession: async () => { g2.push("B.observe"); }, rejectStaleAction: async () => { g2.push("B.reject"); }, rollback: async () => { g2.push("B.rollback"); }, cleanupRemovableSuccessorEffects: async () => { g2.push("A.cleanup"); } };
  }, { readT0: async () => ({ priorUnsuperseded: true, successorAbsent: true }), readT8: async () => ({ priorRetained: true, successorEffectsAbsent: true }), readT9: async () => ({ auditCount: 1, securityCount: 0, privacySafe: true }), readT10: async () => ({ exactReferents: true, residueCount: 0 }) });
  expect(g2.join(",") === "A.begin,A.write,A.commit,B.begin,B.observe,B.reject,B.rollback,A.cleanup", "G2 timeline order differs.");
  await rejects(() => executeR2G2T0T10(() => ({ connectionId: "same", begin: async () => {}, writeSupersession: async () => {}, commit: async () => {}, observeCommittedSupersession: async () => {}, rejectStaleAction: async () => {}, rollback: async () => {}, cleanupRemovableSuccessorEffects: async () => {} }), { readT0: async () => ({ priorUnsuperseded: true, successorAbsent: true }), readT8: async () => ({ priorRetained: true, successorEffectsAbsent: true }), readT9: async () => ({ auditCount: 1, securityCount: 0, privacySafe: true }), readT10: async () => ({ exactReferents: true, residueCount: 0 }) }), "G2 shared connection passed.");
  console.log(`Task 50 exact G1/G2 tests: ${checks} / ${checks} PASS`);
}
run().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });