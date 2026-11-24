-- Optional performance indexes on top of the provided database.sql.
-- They don't change tables or data and are idempotent (IF NOT EXISTS).

-- Balances, holdings and the portfolio filter orders by user, then by
-- instrument and status.
CREATE INDEX IF NOT EXISTS orders_userid_instrumentid_status_idx
  ON orders (userid, instrumentid, status);

-- "Latest price per instrument" (DISTINCT ON / ORDER BY date DESC LIMIT 1).
CREATE INDEX IF NOT EXISTS marketdata_instrumentid_date_idx
  ON marketdata (instrumentid, date DESC);
