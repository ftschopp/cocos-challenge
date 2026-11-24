import pg from 'pg';
import { DataSource, type EntityManager } from 'typeorm';
import { InstrumentEntity } from '@/db/entities/instrument';
import { OrderEntity } from '@/db/entities/order';
import { UserEntity } from '@/db/entities/user';

const TIMESTAMP_WITHOUT_TIME_ZONE_OID = 1114;

// orders.datetime has no time zone. We always write it in UTC (see insertOrder),
// so read it back as UTC instead of the process's local zone (Lambda runs in
// UTC, a laptop in Buenos Aires doesn't).
pg.types.setTypeParser(
  TIMESTAMP_WITHOUT_TIME_ZONE_OID,
  (value) => new Date(`${value.replace(' ', 'T')}Z`),
);

let dataSource: Promise<DataSource> | undefined;

const createDataSource = (): DataSource => {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL is not set');
  }

  return new DataSource({
    type: 'postgres',
    // SSL is configured through the connection string (e.g. ?sslmode=verify-full).
    url,
    // marketdata has no entity: it's read-only, always through aggregate SQL
    // (DISTINCT ON) in market-data.repository.ts.
    entities: [UserEntity, InstrumentEntity, OrderEntity],
    synchronize: false,
    logging: process.env.DB_LOGGING === 'true' ? ['query', 'error'] : ['error'],
    // A Lambda container serves one request at a time; two connections are
    // enough and keep a burst of containers from exhausting Postgres.
    poolSize: 2,
    extra: {
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 60_000,
      // Enforced by Postgres, all below the Lambda's 10 s timeout. Nothing in the
      // process can end a transaction stuck on a query: when Middy answers a
      // timeout, the handler is still awaiting, and Lambda freezes it, finally and all.
      lock_timeout: 3_000,
      statement_timeout: 5_000,
      // Ends a transaction a frozen Lambda left open, and releases its locks.
      idle_in_transaction_session_timeout: 5_000,
    },
  });
};

/**
 * Initialized once per Lambda container and reused across invocations.
 * A failed initialization is not cached, so the next invocation retries.
 */
export const getDataSource = (): Promise<DataSource> => {
  dataSource ??= createDataSource()
    .initialize()
    .catch((error: unknown) => {
      dataSource = undefined;
      throw error;
    });
  return dataSource;
};

export type IsolationLevel = 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE';

/** An open transaction: query through `manager`. */
export type Transaction = {
  manager: EntityManager;
  commit: () => Promise<void>;
  /** Never throws, so a catch can always call it. Does nothing once committed. */
  rollback: () => Promise<void>;
  /** Gives the connection back to the pool. */
  release: () => Promise<void>;
};

/**
 * Opens a transaction, for a try/catch/finally: commit at the end of the try,
 * roll back in the catch, release in the finally. A transaction that's never
 * released keeps its connection, and its locks.
 */
export const beginTransaction = async (
  isolation: IsolationLevel = 'READ COMMITTED',
): Promise<Transaction> => {
  const runner = (await getDataSource()).createQueryRunner();
  try {
    await runner.connect();
    await runner.startTransaction(isolation);
  } catch (error) {
    await runner.release();
    throw error;
  }

  return {
    manager: runner.manager,
    commit: () => runner.commitTransaction(),
    rollback: async () => {
      // A failed COMMIT leaves it active too, and still needs the rollback.
      if (!runner.isTransactionActive) {
        return;
      }
      try {
        await runner.rollbackTransaction();
      } catch (error) {
        // Rethrowing would replace the error the caller's catch is handling, the
        // one worth reporting. A rollback fails when the connection broke, and
        // TypeORM has already handed that one back to the pool to be discarded.
        console.error('Rollback failed', error);
      }
    },
    release: () => runner.release(),
  };
};

/** Runs `work` on the shared connection pool, outside a transaction. */
export const withManager = async <T>(work: (manager: EntityManager) => Promise<T>): Promise<T> =>
  work((await getDataSource()).manager);

// What handlers receive by injection, so tests can swap in a fake.
export type BeginTransaction = typeof beginTransaction;
export type WithManager = typeof withManager;

export const closeDataSource = async (): Promise<void> => {
  const current = dataSource;
  dataSource = undefined;
  if (current) {
    await (await current).destroy();
  }
};
