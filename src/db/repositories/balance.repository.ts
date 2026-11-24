import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';

export type CashBalance = {
  /** Pesos from FILLED orders: transfers in/out plus sale proceeds minus purchase costs. */
  balance: Decimal;
  /** Pesos committed to open (NEW) BUY orders. */
  reserved: Decimal;
  available: Decimal;
};

export type ShareBalance = {
  /** Net shares from FILLED orders. */
  held: number;
  /** Shares committed to open (NEW) SELL orders. */
  reserved: number;
  available: number;
};

export const getCashBalance = async (
  manager: EntityManager,
  userId: number,
): Promise<CashBalance> => {
  // For CASH_IN / CASH_OUT the size column is the peso amount (instrument ARS).
  const [row] = (await manager.query(
    `SELECT
       COALESCE(SUM(CASE side
           WHEN 'CASH_IN'  THEN size
           WHEN 'CASH_OUT' THEN -size
           WHEN 'SELL'     THEN size * price
           WHEN 'BUY'      THEN -size * price
         END) FILTER (WHERE status = 'FILLED'), 0) AS balance,
       COALESCE(SUM(size * price) FILTER (WHERE status = 'NEW' AND side = 'BUY'), 0) AS reserved,
       MIN(id) FILTER (WHERE status = 'FILLED' AND side IN ('BUY', 'SELL') AND price IS NULL)
         AS unpriced_trade_id
     FROM orders
     WHERE userid = $1`,
    [userId],
  )) as [{ balance: string; reserved: string; unpriced_trade_id: number | null }];

  // SUM skips NULLs, so a trade without a price would silently drop out of the
  // balance. It's corrupt data, the same as in findFilledTrades.
  if (row.unpriced_trade_id !== null) {
    throw new Error(`FILLED order ${row.unpriced_trade_id} has no price`);
  }

  const balance = new Decimal(row.balance);
  const reserved = new Decimal(row.reserved);
  return { balance, reserved, available: balance.minus(reserved) };
};

/**
 * The same net quantity that computeHoldings (domain/portfolio.ts) derives for
 * the portfolio. It's added up in SQL so that validating a SELL doesn't load
 * every trade; test/holdings.e2e.test.ts checks that the two stay in sync.
 */
export const getShareBalance = async (
  manager: EntityManager,
  userId: number,
  instrumentId: number,
): Promise<ShareBalance> => {
  const [row] = (await manager.query(
    `SELECT
       COALESCE(SUM(CASE side WHEN 'BUY' THEN size ELSE -size END)
         FILTER (WHERE status = 'FILLED'), 0) AS held,
       COALESCE(SUM(size) FILTER (WHERE status = 'NEW' AND side = 'SELL'), 0) AS reserved
     FROM orders
     WHERE userid = $1 AND instrumentid = $2 AND side IN ('BUY', 'SELL')`,
    [userId, instrumentId],
  )) as [{ held: string; reserved: string }];

  // SUM over INT yields BIGINT, which node-postgres returns as a string.
  const held = Number(row.held);
  const reserved = Number(row.reserved);
  return { held, reserved, available: held - reserved };
};
