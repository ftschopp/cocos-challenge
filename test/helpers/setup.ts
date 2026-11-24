import { afterAll, beforeEach, inject } from 'vitest';
import { closeDataSource, getDataSource } from '@/db/data-source';

// The handlers read DATABASE_URL lazily, on their first query.
process.env.DATABASE_URL = inject('databaseUrl');

beforeEach(async () => {
  const dataSource = await getDataSource();
  await dataSource.query(`
    TRUNCATE orders RESTART IDENTITY;
    INSERT INTO orders SELECT * FROM orders_seed;
    SELECT setval(pg_get_serial_sequence('orders', 'id'), (SELECT MAX(id) FROM orders));
  `);
});

afterAll(closeDataSource);
