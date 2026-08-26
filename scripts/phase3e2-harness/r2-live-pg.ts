/**
 * Task #58 — pg connection factory. The client constructor is injected, so
 * this module never imports the real `pg` package at the type level for
 * tests and performs zero connections at construction time -- a connection
 * is opened only when a caller actually invokes the returned factory.
 */
export interface R2PgQueryResult<T = Record<string, unknown>> {
  readonly rows: readonly T[];
  readonly rowCount: number;
}

/** The minimal `pg.Client`-shaped surface this module depends on. */
export interface R2PgClientLike {
  connect(): Promise<void>;
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<R2PgQueryResult<T>>;
  end(): Promise<void>;
}

export type R2PgClientConstructor = new (config: { readonly connectionString: string }) => R2PgClientLike;

export interface R2PgConnectionFactoryConfiguration {
  readonly databaseUrl: string;
  readonly ClientConstructor: R2PgClientConstructor;
}

export interface R2PgConnection {
  readonly connectionId: string;
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<R2PgQueryResult<T>>;
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  close(): Promise<void>;
}

/**
 * Builds a factory that opens one fresh connection per call. Constructing
 * the factory itself performs no I/O; nothing is connected until the
 * returned function is invoked.
 */
export function createR2PgConnectionFactory(configuration: R2PgConnectionFactoryConfiguration): () => R2PgConnection {
  let counter = 0;
  return () => {
    counter += 1;
    const connectionId = `r2-pg-${counter}`;
    const client = new configuration.ClientConstructor({ connectionString: configuration.databaseUrl });
    let connected = false;
    let inTransaction = false;
    async function ensureConnected(): Promise<void> {
      if (!connected) {
        await client.connect();
        connected = true;
      }
    }
    return Object.freeze({
      connectionId,
      async query<T>(text: string, params?: readonly unknown[]) {
        await ensureConnected();
        return client.query<T>(text, params);
      },
      async begin() {
        await ensureConnected();
        if (inTransaction) throw new Error(`R2 pg connection ${connectionId} is already inside a transaction.`);
        await client.query("BEGIN");
        inTransaction = true;
      },
      async commit() {
        if (!inTransaction) throw new Error(`R2 pg connection ${connectionId} has no open transaction to commit.`);
        await client.query("COMMIT");
        inTransaction = false;
      },
      async rollback() {
        if (!inTransaction) return;
        await client.query("ROLLBACK");
        inTransaction = false;
      },
      async close() {
        await client.end();
      },
    });
  };
}
