import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import type { MarketPrice } from '@/domain/market-price';

type LatestPriceRow = {
  instrumentid: number;
  close: string;
  previousclose: string | null;
};

/** Latest close / previous close per instrument (marketdata holds the last days). */
export const getLatestPrices = async (
  manager: EntityManager,
  instrumentIds: readonly number[],
): Promise<Map<number, MarketPrice>> => {
  if (instrumentIds.length === 0) {
    return new Map();
  }

  const rows = (await manager.query(
    `SELECT DISTINCT ON (instrumentid) instrumentid, close, previousclose
     FROM marketdata
     WHERE instrumentid = ANY($1) AND close IS NOT NULL
     ORDER BY instrumentid, date DESC, id DESC`,
    [instrumentIds],
  )) as LatestPriceRow[];

  return new Map(
    rows.map((row) => [
      row.instrumentid,
      {
        close: new Decimal(row.close),
        previousClose: row.previousclose === null ? null : new Decimal(row.previousclose),
      },
    ]),
  );
};

export const getLatestPrice = async (
  manager: EntityManager,
  instrumentId: number,
): Promise<MarketPrice | undefined> =>
  (await getLatestPrices(manager, [instrumentId])).get(instrumentId);
