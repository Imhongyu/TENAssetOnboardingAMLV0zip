/**
 * Task #58 — dormant live-composition entrypoint. Wires the concrete
 * transports built in this task (r2-live-http-transport, r2-live-auth-
 * transport, r2-live-pg, r2-live-g-transport, r2-live-fixture-transport)
 * into the already-reviewed frozen composition path:
 *
 *   concrete transports
 *     -> createR2ConcreteProductionAdapterBundle   (CommittedFAdapterBundle)
 *     -> createR2ManifestBoundExecutionSupport      (R2ProductionExecutionSupport)
 *     -> composeR2CommittedFExecutionAdapter        (CommittedFExecutionAdapter, usable by executeCommittedFPlan)
 *
 *   concrete G transports -> createR2ProductionGIoAdapter (G2Io, usable by executeG2)
 *
 * This module performs ZERO I/O on import. Every export is a plain factory
 * function; a caller must explicitly invoke one with an explicit
 * `R2LiveLiveConfiguration` (from r2-live-config.ts, itself read only when
 * called) to get a live-capable object. Nothing here is registered with
 * runLane2Acceptance, runtime-factory.ts, or any CLI entrypoint -- reaching
 * live Supabase/Postgres still requires a separate, explicit, reviewed
 * activation step outside Task #58's scope.
 */
import {
  createCommittedFPlanFromManifest,
  type CommittedFFixtureKey,
  type CommittedFManifest,
  type CommittedFPersona,
} from "./committed-f-contract";
import { createR2AuxiliaryFixtureManifest } from "./r2-auxiliary-fixture-manifest";
import {
  createR2ConcreteProductionAdapterBundle,
  createR2ManifestBoundExecutionSupport,
  type R2ManifestFixtureRule,
} from "./r2-concrete-production-adapter";
import { composeR2CommittedFExecutionAdapter, type R2ProductionExecutionSupport } from "./r2-production-adapter-bundle";
import type { CommittedFExecutionAdapter } from "./committed-f-executor";
import { createR2ProductionGIoAdapter, type R2ProductionGIoAdapter } from "./r2-g-production-adapter";
import type { R2LiveConfig } from "./r2-live-config";
import { createR2LiveHttpTransport, createR2RequestSequenceCursor, type R2FetchLike } from "./r2-live-http-transport";
import { createR2LiveAuthTransportPorts } from "./r2-live-auth-transport";
import { createR2PgConnectionFactory, type R2PgClientConstructor } from "./r2-live-pg";
import {
  createR2LiveG1Transport,
  createR2LiveG2Transport,
  createR2LiveGAuxiliaryCleanupTransport,
  createR2LiveGAuxiliaryResidueTransport,
} from "./r2-live-g-transport";
import { createR2LiveFixtureTransport, R2_FIXTURE_INSERT_PLANS } from "./r2-live-fixture-transport";

/**
 * Extends the validated R2-only config with the two injectable I/O surfaces
 * this module never imports at module scope: a `fetch`-like function and a
 * `pg.Client`-like constructor. A real activation script supplies the real
 * `fetch` global and the real `pg` package's `Client`; tests supply fakes.
 * Keeping them as required, explicit fields is what lets this whole module
 * remain zero-I/O on import.
 */
export interface R2LiveActivationConfiguration extends R2LiveConfig {
  readonly fetchImpl: R2FetchLike;
  readonly pgClientConstructor: R2PgClientConstructor;
  /**
   * Task #69 — optional, additive pass-through to
   * createR2ConcreteProductionAdapterBundle's identically-named hook. Every
   * existing caller that omits it (including r2-task65-smoke.ts and all
   * existing tests) keeps today's exact behavior.
   */
  readonly onAccessTokenCaptured?: (entry: {
    readonly actualUserId: string;
    readonly persona: CommittedFPersona;
    readonly marker: string;
    readonly email: string;
    readonly accessToken: string;
  }) => void;
}

/**
 * Derived from the same registry the fixture transport uses -- see its
 * module doc comment for the residual-scope note this inherits. `firm` is
 * read from each plan's own `firm` field (not a single hardcoded
 * `key === "FIRM_B"` check), because Task #58R1 adds a second firm-b key
 * (F8_OTHER_FIRM_CONFIG) alongside the FIRM_B root itself.
 */
function liveManifestFixtureRules(): readonly R2ManifestFixtureRule[] {
  return (Object.keys(R2_FIXTURE_INSERT_PLANS) as CommittedFFixtureKey[]).map((key) => ({
    key,
    table: R2_FIXTURE_INSERT_PLANS[key]!.table,
    firm: R2_FIXTURE_INSERT_PLANS[key]!.firm,
    retained: false,
  }));
}

export interface R2LiveCommittedFAdapters {
  readonly executionAdapter: CommittedFExecutionAdapter;
  readonly gIoAdapter: R2ProductionGIoAdapter;
  /**
   * Must be called with the bootstrapped manifest (and its derived auxiliary
   * fixture manifest) before any G1/G2 call. Not automatic: G1/G2 cannot run
   * before the auxiliary graph exists, and this task performs no live I/O to
   * discover that graph, so binding stays an explicit, separate step.
   */
  readonly bindGManifest: (manifest: CommittedFManifest) => void;
}

/**
 * Explicit, single call site that assembles every live transport for a given
 * validated configuration. Does not itself perform I/O; each transport lazily
 * opens connections/HTTP requests only when its methods are invoked.
 */
export function createR2LiveCommittedFAdapters(configuration: R2LiveActivationConfiguration): R2LiveCommittedFAdapters {
  const http = createR2LiveHttpTransport({
    fetchImpl: configuration.fetchImpl,
    secretKey: configuration.secretKey,
    publishableKey: configuration.publishableKey,
    cursor: createR2RequestSequenceCursor(),
  });
  const auth = createR2LiveAuthTransportPorts({
    fetchImpl: configuration.fetchImpl,
    projectUrl: configuration.projectUrl,
    secretKey: configuration.secretKey,
  });
  const pgFactory = createR2PgConnectionFactory({
    databaseUrl: configuration.databaseUrl,
    ClientConstructor: configuration.pgClientConstructor,
  });
  const fixtures = createR2LiveFixtureTransport({ openConnection: pgFactory });

  const bundle = createR2ConcreteProductionAdapterBundle({
    projectRef: configuration.projectRef,
    projectUrl: configuration.projectUrl,
    auth,
    http,
    unauthenticatedHttp: http,
    evidence: fixtures,
    cleanup: fixtures,
    ...(configuration.onAccessTokenCaptured ? { onAccessTokenCaptured: configuration.onAccessTokenCaptured } : {}),
  });

  const support: R2ProductionExecutionSupport = createR2ManifestBoundExecutionSupport(
    fixtures,
    liveManifestFixtureRules(),
    {
      createAuxiliary: (manifest: CommittedFManifest) => createR2AuxiliaryFixtureManifest(manifest),
      requiredConsumers: [],
    },
  );

  const executionAdapter = composeR2CommittedFExecutionAdapter(bundle, support);

  let boundManifest: CommittedFManifest | undefined;
  let boundAuxiliary: ReturnType<typeof createR2AuxiliaryFixtureManifest> | undefined;

  const requireAuxiliary = () => {
    if (!boundAuxiliary) throw new Error("R2 live G transport used before bindGManifest() supplied a manifest.");
    return boundAuxiliary;
  };

  const gIoAdapter = createR2ProductionGIoAdapter({
    resolveCommittedFManifest: () => {
      if (!boundManifest) throw new Error("R2 live G IO adapter used before a committed-F manifest was bound.");
      return boundManifest;
    },
    g1: createR2LiveG1Transport({
      openConnection: pgFactory,
      lockedAssessmentId: () => requireAuxiliary().records.G1_LOCKED_ASSESSMENT.id,
    }),
    g2: createR2LiveG2Transport({
      openConnection: pgFactory,
      priorAssessmentId: () => requireAuxiliary().records.G2_PRIOR_ASSESSMENT.id,
      successorAssessmentId: () => requireAuxiliary().records.G2_SUCCESSOR_ASSESSMENT.id,
      // writeSupersession mirrors fn_supersede_cpi_assessment's effect
      // directly against the two IDs above -- it deliberately does not call
      // the real RPC (see r2-live-g-transport.ts module doc for why: this
      // exact-primitive harness must not depend on that RPC's own,
      // firm-wide questionnaire_version_id re-lookup; see memory note
      // cpi-supersede-rpc-scope).
    }),
    cleanup: createR2LiveGAuxiliaryCleanupTransport({ openConnection: pgFactory }),
    residue: createR2LiveGAuxiliaryResidueTransport({ openConnection: pgFactory }),
  });

  const bindGManifest = (manifest: CommittedFManifest): void => {
    boundManifest = manifest;
    boundAuxiliary = createR2AuxiliaryFixtureManifest(manifest);
  };

  return Object.freeze({ executionAdapter, gIoAdapter, bindGManifest });
}

/**
 * Reference-only helper showing the manifest is a pure, side-effect-free
 * derivation (used by request-ID sequencing in r2-live-http-transport.ts and
 * available here for callers assembling a full run). Not itself part of the
 * frozen executor contract.
 */
export function derivedCommittedFPlan(manifest: CommittedFManifest) {
  return createCommittedFPlanFromManifest(manifest);
}
