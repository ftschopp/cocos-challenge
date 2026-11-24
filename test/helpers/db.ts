import { getDataSource } from '@/db/data-source';

/** Runs SQL against the test database, for fixtures and assertions. */
export const sql = async <T = Record<string, unknown>>(
  query: string,
  params: unknown[] = [],
): Promise<T[]> => (await getDataSource()).query(query, params);

/** A FILLED peso deposit (CASH_IN into the ARS instrument). */
export const deposit = (userId: number, pesos: number) =>
  sql(
    `INSERT INTO orders (instrumentid, userid, size, price, type, side, status, datetime)
     SELECT id, $1, $2, 1, 'MARKET', 'CASH_IN', 'FILLED', now() AT TIME ZONE 'UTC'
     FROM instruments WHERE ticker = 'ARS'`,
    [userId, pesos],
  );
