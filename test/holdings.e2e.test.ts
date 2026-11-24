import { describe, expect, it } from 'vitest';
import { getDataSource } from '@/db/data-source';
import { getShareBalance } from '@/db/repositories/balance.repository';
import { findFilledTrades } from '@/db/repositories/order.repository';
import { computeHoldings } from '@/domain/portfolio';
import { handler as createOrderHandler } from '@/functions/create-order/lambda';
import { bearer, invoke } from './helpers/http';

const sendOrder = (body: unknown) =>
  invoke(createOrderHandler, { method: 'POST', path: '/orders', headers: bearer(1), body });

// Holdings are computed twice: in SQL by getShareBalance (to validate SELL
// orders) and in the domain by computeHoldings (for the portfolio).
describe('share holdings', () => {
  it('agree between the SQL balance and the domain calculation', async () => {
    // On top of the seed: one more buy of PAMP and a partial sale of METR.
    await sendOrder({ instrumentId: 47, side: 'BUY', type: 'MARKET', size: 15 });
    await sendOrder({ instrumentId: 54, side: 'SELL', type: 'MARKET', size: 120 });

    const { manager } = await getDataSource();
    const trades = await findFilledTrades(manager, 1);
    const holdings = new Map(computeHoldings(trades).map((h) => [h.instrumentId, h.quantity]));
    const instrumentIds = [...new Set(trades.map((trade) => trade.instrumentId))];

    const comparison = await Promise.all(
      instrumentIds.map(async (instrumentId) => ({
        instrumentId,
        sql: (await getShareBalance(manager, 1, instrumentId)).held,
        domain: holdings.get(instrumentId) ?? 0,
      })),
    );

    // computeHoldings leaves out closed or oversold positions (BMA in the seed).
    expect(comparison.map(({ sql, domain }) => Math.max(sql, 0) === domain)).not.toContain(false);
    expect(comparison).toEqual(
      expect.arrayContaining([
        { instrumentId: 47, sql: 55, domain: 55 },
        { instrumentId: 54, sql: 380, domain: 380 },
        { instrumentId: 31, sql: -10, domain: 0 },
      ]),
    );
  });
});
