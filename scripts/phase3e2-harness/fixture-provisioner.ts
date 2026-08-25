import type { CleanupTable } from "./safety";
import { assertManifestIsTestScoped } from "./safety";
import type {
  FixtureDescriptor,
  FixtureKey,
  FixtureKind,
  FixtureManifest,
} from "./types";

export type FixtureLifecycleState = "PLANNED" | "CREATED" | "FAILED" | "CLEANED" | "RETAINED";

export interface FixtureOwnership {
  readonly runId: string;
  readonly marker: string;
  readonly objectType: FixtureKind;
  readonly table: CleanupTable;
}

export interface SyntheticFixturePayload {
  readonly id: string;
  readonly runId: string;
  readonly marker: string;
  readonly objectType: FixtureKind;
  readonly table: CleanupTable;
  readonly expectedDisposition: "remove";
  readonly attributes: Readonly<Record<string, string>>;
}

export interface ExactFixtureProbe {
  readonly exists: boolean;
  readonly id: string;
  readonly ownership?: FixtureOwnership;
}

export interface ExactFixtureStore {
  inspect(target: {
    readonly table: CleanupTable;
    readonly id: string;
  }): Promise<ExactFixtureProbe>;
  create(payload: SyntheticFixturePayload): Promise<{ readonly id: string }>;
  deleteExact(target: SyntheticFixturePayload): Promise<{ readonly affectedCount: number }>;
  countExact(target: SyntheticFixturePayload): Promise<number>;
}

export interface FixtureLifecycleRecord {
  readonly key: FixtureKey;
  readonly id: string;
  readonly runId: string;
  readonly marker: string;
  readonly objectType: FixtureKind;
  readonly table: CleanupTable;
  readonly expectedDisposition: "remove";
  readonly state: FixtureLifecycleState;
  readonly failureReason?: string;
}

export interface CompensationReport {
  readonly status: "compensated" | "incomplete" | "not-required";
  readonly cleanedFixtureKeys: readonly FixtureKey[];
  readonly unresolvedFixtureKeys: readonly FixtureKey[];
}

export class FixtureCollisionError extends Error {
  constructor(readonly fixtureKey: FixtureKey) {
    super("An exact synthetic fixture ID already exists; provisioning stopped without adoption.");
    this.name = "FixtureCollisionError";
  }
}

export class FixtureProvisioningError extends Error {
  constructor(
    readonly fixtureKey: FixtureKey,
    readonly causeMessage: string,
  ) {
    super("Synthetic fixture provisioning failed; only proven-created rows may be compensated.");
    this.name = "FixtureProvisioningError";
  }
}

const TABLE_BY_FIXTURE_KIND: Readonly<Record<FixtureKind, CleanupTable>> = {
  firm: "firms",
  fund: "funds",
  case: "cases",
  "questionnaire-version": "cpi_questionnaire_versions",
  "cpi-config": "cpi_readiness_item_config",
  "cpi-assessment": "cpi_assessments",
  document: "documents",
  "document-extraction": "document_extractions",
  "document-field": "document_extracted_fields",
  "kyc-fact": "kyc_evidence_facts",
  "pi-evidence": "pi_financial_evidence",
  "evidence-link": "cpi_evidence_links",
  "profile-role": "profile_additional_roles",
};

export function tableForFixtureKind(kind: FixtureKind): CleanupTable {
  return TABLE_BY_FIXTURE_KIND[kind];
}

function stableProvisioningOrder(manifest: FixtureManifest): readonly FixtureKey[] {
  const ordered: FixtureKey[] = [];
  const visiting = new Set<FixtureKey>();
  const visited = new Set<FixtureKey>();

  const visit = (key: FixtureKey): void => {
    if (visited.has(key)) return;
    if (visiting.has(key)) throw new Error("Synthetic fixture dependency graph contains a cycle.");
    visiting.add(key);
    for (const dependency of manifest.fixtureDescriptors[key].dependsOn) visit(dependency);
    visiting.delete(key);
    visited.add(key);
    ordered.push(key);
  };

  for (const key of Object.keys(manifest.fixtureDescriptors) as FixtureKey[]) visit(key);
  return Object.freeze(ordered);
}

function descriptorRecord(
  manifest: FixtureManifest,
  descriptor: FixtureDescriptor,
  state: FixtureLifecycleState,
  failureReason?: string,
): FixtureLifecycleRecord {
  const record: FixtureLifecycleRecord = {
    key: descriptor.key,
    id: descriptor.id,
    runId: manifest.runId,
    marker: manifest.marker,
    objectType: descriptor.kind,
    table: tableForFixtureKind(descriptor.kind),
    expectedDisposition: "remove",
    state,
    ...(failureReason ? { failureReason } : {}),
  };
  return Object.freeze(record);
}

function payloadFor(
  manifest: FixtureManifest,
  descriptor: FixtureDescriptor,
): SyntheticFixturePayload {
  const table = tableForFixtureKind(descriptor.kind);
  return Object.freeze({
    id: descriptor.id,
    runId: manifest.runId,
    marker: manifest.marker,
    objectType: descriptor.kind,
    table,
    expectedDisposition: "remove",
    attributes: Object.freeze({
      id: descriptor.id,
      phase3e2_run_id: manifest.runId,
      phase3e2_marker: manifest.marker,
      object_type: descriptor.kind,
    }),
  });
}

function ownsExactFixture(
  probe: ExactFixtureProbe,
  payload: SyntheticFixturePayload,
): boolean {
  return probe.exists
    && probe.id === payload.id
    && probe.ownership?.runId === payload.runId
    && probe.ownership.marker === payload.marker
    && probe.ownership.objectType === payload.objectType
    && probe.ownership.table === payload.table;
}

/**
 * Exact fixture lifecycle used by both local fakes and a future reviewed
 * adapter. It never accepts a caller-supplied row, wildcard, or inferred ID.
 */
export class ExactSyntheticFixtureProvisioner {
  private readonly order: readonly FixtureKey[];
  private readonly recordsByKey = new Map<FixtureKey, FixtureLifecycleRecord>();
  private readonly payloadsByKey = new Map<FixtureKey, SyntheticFixturePayload>();

  constructor(
    readonly manifest: FixtureManifest,
    private readonly store: ExactFixtureStore,
  ) {
    assertManifestIsTestScoped(manifest);
    this.order = stableProvisioningOrder(manifest);
    for (const key of this.order) {
      const descriptor = manifest.fixtureDescriptors[key];
      this.recordsByKey.set(key, descriptorRecord(manifest, descriptor, "PLANNED"));
      this.payloadsByKey.set(key, payloadFor(manifest, descriptor));
    }
  }

  lifecycle(): readonly FixtureLifecycleRecord[] {
    return Object.freeze(
      this.order.map((key) => this.recordsByKey.get(key) as FixtureLifecycleRecord),
    );
  }

  payload(key: FixtureKey): SyntheticFixturePayload {
    const payload = this.payloadsByKey.get(key);
    if (!payload) throw new Error("Unknown synthetic fixture key.");
    return payload;
  }

  descriptor(key: FixtureKey): FixtureDescriptor {
    const descriptor = this.manifest.fixtureDescriptors[key];
    if (!descriptor) throw new Error("Unknown synthetic fixture key.");
    return descriptor;
  }

  private setState(key: FixtureKey, state: FixtureLifecycleState, reason?: string): void {
    const descriptor = this.descriptor(key);
    this.recordsByKey.set(key, descriptorRecord(this.manifest, descriptor, state, reason));
  }

  async precheck(key: FixtureKey): Promise<ExactFixtureProbe> {
    const payload = this.payload(key);
    return this.store.inspect({ table: payload.table, id: payload.id });
  }

  async provision(): Promise<void> {
    for (const key of this.order) {
      const descriptor = this.descriptor(key);
      for (const dependency of descriptor.dependsOn) {
        const dependencyRecord = this.recordsByKey.get(dependency);
        if (dependencyRecord?.state !== "CREATED" && dependencyRecord?.state !== "RETAINED") {
          this.setState(key, "FAILED", `dependency-not-created:${dependency}`);
          throw new FixtureProvisioningError(key, "A fixture dependency was not created.");
        }
      }

      const payload = this.payload(key);
      const probe = await this.store.inspect({ table: payload.table, id: payload.id });
      if (probe.exists) {
        this.setState(key, "FAILED", "exact-ID-collision");
        throw new FixtureCollisionError(key);
      }

      try {
        const created = await this.store.create(payload);
        if (created.id !== payload.id) {
          this.setState(key, "FAILED", "create-returned-unexpected-ID");
          throw new Error("Fixture adapter returned an ID other than the exact manifest ID.");
        }
        const ownership = await this.store.inspect({ table: payload.table, id: payload.id });
        if (!ownsExactFixture(ownership, payload)) {
          this.setState(key, "FAILED", "created-row-ownership-unproven");
          throw new Error("Created fixture ownership could not be proven.");
        }
        this.setState(key, "CREATED");
      } catch (error) {
        if (this.recordsByKey.get(key)?.state !== "FAILED") {
          this.setState(key, "FAILED", error instanceof Error ? error.message : "create-failed");
        }
        throw new FixtureProvisioningError(
          key,
          error instanceof Error ? error.message : "Synthetic fixture creation failed.",
        );
      }
    }
  }

  markRetained(key: FixtureKey): void {
    if (this.recordsByKey.get(key)?.state !== "CREATED") {
      throw new Error("Only a proven-created fixture may be marked retained.");
    }
    this.setState(key, "RETAINED");
  }

  recordCleaned(key: FixtureKey): void {
    const state = this.recordsByKey.get(key)?.state;
    if (state !== "CREATED" && state !== "RETAINED") {
      throw new Error("Only a created or retained fixture may be marked cleaned.");
    }
    if (state === "RETAINED") {
      throw new Error("Immutable retained evidence is not a mutable fixture cleanup target.");
    }
    this.setState(key, "CLEANED");
  }

  /**
   * Compensation is intentionally independent from provisioning success. It
   * can delete only rows in CREATED state after re-proving exact ownership.
   */
  async compensateCreated(): Promise<CompensationReport> {
    const created = this.order.filter((key) => this.recordsByKey.get(key)?.state === "CREATED");
    if (created.length === 0) return { status: "not-required", cleanedFixtureKeys: [], unresolvedFixtureKeys: [] };

    const cleanedFixtureKeys: FixtureKey[] = [];
    const unresolvedFixtureKeys: FixtureKey[] = [];
    for (const key of [...created].reverse()) {
      const payload = this.payload(key);
      const probe = await this.store.inspect({ table: payload.table, id: payload.id });
      if (!ownsExactFixture(probe, payload)) {
        unresolvedFixtureKeys.push(key);
        continue;
      }
      try {
        const deletion = await this.store.deleteExact(payload);
        const remaining = await this.store.countExact(payload);
        if (deletion.affectedCount !== 1 || remaining !== 0) {
          unresolvedFixtureKeys.push(key);
          continue;
        }
        this.setState(key, "CLEANED");
        cleanedFixtureKeys.push(key);
      } catch {
        unresolvedFixtureKeys.push(key);
      }
    }
    return {
      status: unresolvedFixtureKeys.length === 0 ? "compensated" : "incomplete",
      cleanedFixtureKeys: Object.freeze(cleanedFixtureKeys),
      unresolvedFixtureKeys: Object.freeze(unresolvedFixtureKeys),
    };
  }
}

/**
 * A deterministic local store. It is deliberately exact-keyed and has no
 * query, pattern, truncate, or broad deletion capability.
 */
export class InMemoryExactFixtureStore implements ExactFixtureStore {
  private readonly rows = new Map<string, SyntheticFixturePayload>();

  private key(table: CleanupTable, id: string): string {
    return `${table}\u0000${id}`;
  }

  seed(payload: SyntheticFixturePayload): void {
    this.rows.set(this.key(payload.table, payload.id), Object.freeze(payload));
  }

  async inspect(target: { readonly table: CleanupTable; readonly id: string }): Promise<ExactFixtureProbe> {
    const row = this.rows.get(this.key(target.table, target.id));
    return row
      ? {
        exists: true,
        id: row.id,
        ownership: {
          runId: row.runId,
          marker: row.marker,
          objectType: row.objectType,
          table: row.table,
        },
      }
      : { exists: false, id: target.id };
  }

  async create(payload: SyntheticFixturePayload): Promise<{ readonly id: string }> {
    const key = this.key(payload.table, payload.id);
    if (this.rows.has(key)) throw new Error("Exact fixture collision.");
    this.rows.set(key, Object.freeze({ ...payload, attributes: Object.freeze({ ...payload.attributes }) }));
    return { id: payload.id };
  }

  async deleteExact(payload: SyntheticFixturePayload): Promise<{ readonly affectedCount: number }> {
    const current = this.rows.get(this.key(payload.table, payload.id));
    if (!current || !ownsExactFixture(
      {
        exists: true,
        id: current.id,
        ownership: {
          runId: current.runId,
          marker: current.marker,
          objectType: current.objectType,
          table: current.table,
        },
      },
      payload,
    )) {
      return { affectedCount: 0 };
    }
    this.rows.delete(this.key(payload.table, payload.id));
    return { affectedCount: 1 };
  }

  async countExact(payload: SyntheticFixturePayload): Promise<number> {
    return this.rows.has(this.key(payload.table, payload.id)) ? 1 : 0;
  }
}