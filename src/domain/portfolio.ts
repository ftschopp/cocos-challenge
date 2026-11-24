import Decimal from 'decimal.js';
import { dailyReturnPercent, type MarketPrice, percentChange } from './market-price';
import type { TradeSide } from './order';

export type Trade = {
  instrumentId: number;
  side: TradeSide;
  size: number;
  price: Decimal;
};

export type Holding = {
  instrumentId: number;
  quantity: number;
  /** Cost of the shares currently held, at their weighted average price. */
  costBasis: Decimal;
};

export type PositionValuation = {
  averageCost: Decimal;
  lastPrice: Decimal | null;
  marketValue: Decimal;
  totalReturnPercent: Decimal | null;
  dailyReturnPercent: Decimal | null;
};

/** The holding after one more trade. */
const applyTrade = (holding: Holding, trade: Trade): Holding => {
  if (trade.side === 'BUY') {
    const quantity = holding.quantity + trade.size;
    return {
      ...holding,
      quantity,
      // A buy while oversold (only possible in the seed data) first covers the
      // shortfall; only the shares left over carry cost.
      costBasis:
        holding.quantity >= 0
          ? holding.costBasis.plus(trade.price.times(trade.size))
          : trade.price.times(Math.max(quantity, 0)),
    };
  }

  const quantity = holding.quantity - trade.size;
  if (quantity <= 0) {
    return { ...holding, quantity, costBasis: new Decimal(0) };
  }
  const averageCost = holding.costBasis.dividedBy(holding.quantity);
  return {
    ...holding,
    quantity,
    costBasis: holding.costBasis.minus(averageCost.times(trade.size)),
  };
};

/**
 * Replays FILLED trades (in chronological order) with the weighted average cost
 * method: buys add to the cost basis, sells remove shares at the current average
 * cost, so they don't change it. Only positive holdings are returned.
 */
export const computeHoldings = (trades: readonly Trade[]): Holding[] =>
  [...Map.groupBy(trades, (trade) => trade.instrumentId)]
    .map(([instrumentId, instrumentTrades]) =>
      instrumentTrades.reduce(applyTrade, { instrumentId, quantity: 0, costBasis: new Decimal(0) }),
    )
    .filter((holding) => holding.quantity > 0);

/** Without a market price the position is valued at cost and its returns are unknown. */
export const valueHolding = (
  holding: Holding,
  price: MarketPrice | undefined,
): PositionValuation => {
  const averageCost = holding.costBasis.dividedBy(holding.quantity);

  if (!price) {
    return {
      averageCost,
      lastPrice: null,
      marketValue: holding.costBasis,
      totalReturnPercent: null,
      dailyReturnPercent: null,
    };
  }

  const marketValue = price.close.times(holding.quantity);
  return {
    averageCost,
    lastPrice: price.close,
    marketValue,
    totalReturnPercent: percentChange(holding.costBasis, marketValue),
    dailyReturnPercent: dailyReturnPercent(price),
  };
};
