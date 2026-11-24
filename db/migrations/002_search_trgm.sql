-- Optional: indexes for instrument search, a case/accent-insensitive substring match
-- (LIKE '%term%'). A B-tree can't serve a leading wildcard; a trigram GIN index can.
-- CREATE EXTENSION may require elevated privileges, which is why this lives apart
-- from 001.
--
-- The indexed expressions must match searchable() in
-- src/db/repositories/instrument.repository.ts exactly, or Postgres won't use them.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS instruments_ticker_search_idx
  ON instruments USING gin ((translate(lower(ticker),
    'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
    'aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc')) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS instruments_name_search_idx
  ON instruments USING gin ((translate(lower(name),
    'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
    'aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc')) gin_trgm_ops);
