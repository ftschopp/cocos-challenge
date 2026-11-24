import { readdir, readFile } from 'node:fs/promises';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  // An interface on purpose: augmenting Vitest's ProvidedContext needs declaration merging.
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const dbDir = new URL('../../db/', import.meta.url);

let container: StartedPostgreSqlContainer | undefined;

/** Starts a throwaway Postgres loaded with the provided database.sql plus our migrations. */
export async function setup(project: TestProject): Promise<void> {
  container = await new PostgreSqlContainer('postgres:16-alpine').start();

  const client = new pg.Client({ connectionString: container.getConnectionUri() });
  await client.connect();
  try {
    await client.query(await readFile(new URL('database.sql', dbDir), 'utf8'));

    const migrationsDir = new URL('migrations/', dbDir);
    const migrations = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of migrations) {
      await client.query(await readFile(new URL(file, migrationsDir), 'utf8'));
    }

    // Pristine copy of the seed orders; every test starts from it (see setup.ts).
    await client.query('CREATE TABLE orders_seed AS TABLE orders');
  } finally {
    await client.end();
  }

  project.provide('databaseUrl', container.getConnectionUri());
}

export async function teardown(): Promise<void> {
  await container?.stop();
}
