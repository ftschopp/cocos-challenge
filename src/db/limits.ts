// Limits of the columns in database.sql, checked before writing so a large value
// gets a 400 instead of a Postgres "out of range" error.

/** Largest value of a Postgres INT column: every id and orders.size. */
export const PG_INT_MAX = 2_147_483_647;

/** Largest share count an order can carry. */
export const MAX_ORDER_SIZE = PG_INT_MAX;

/** Largest price orders.price can hold: NUMERIC(10, 2). */
export const MAX_ORDER_PRICE = 99_999_999.99;
