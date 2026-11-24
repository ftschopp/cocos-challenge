import { type EntityManager, In } from 'typeorm';
import { type Instrument, InstrumentEntity } from '@/db/entities/instrument';
import { CURRENCY_INSTRUMENT_TYPE } from '@/domain/instrument';

export const findInstrumentById = (
  manager: EntityManager,
  id: number,
): Promise<Instrument | null> => manager.findOneBy(InstrumentEntity, { id });

export const findInstrumentsByIds = (
  manager: EntityManager,
  ids: readonly number[],
): Promise<Instrument[]> =>
  ids.length === 0 ? Promise.resolve([]) : manager.findBy(InstrumentEntity, { id: In([...ids]) });

const ACCENTED = 'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ';
const UNACCENTED = 'aaaaaeeeeiiiiooooouuuuncaaaaaeeeeiiiiooooouuuunc';

/**
 * Case- and accent-insensitive form of a SQL expression, with built-ins only
 * (no unaccent extension needed). The trigram indexes in
 * db/migrations/002_search_trgm.sql are built on this exact expression.
 */
const searchable = (sql: string) => `translate(lower(${sql}), '${ACCENTED}', '${UNACCENTED}')`;

/** Escapes LIKE wildcards so user input is matched literally. */
const escapeLike = (term: string) => term.replace(/[\\%_]/g, '\\$&');

/**
 * Instruments (the ARS currency excluded) whose ticker or name contains every
 * term. Ranked by exact ticker, then ticker prefix, then ticker alphabetically.
 */
export const findInstrumentMatches = async (
  manager: EntityManager,
  terms: readonly [string, ...string[]],
  limit: number,
): Promise<Instrument[]> => {
  const params: unknown[] = [];
  const param = (value: unknown) => `$${params.push(value)}`;

  const termFilters = terms.map((term) => {
    const pattern = `'%' || ${searchable(param(escapeLike(term)))} || '%'`;
    return `(${searchable('i.ticker')} LIKE ${pattern} OR ${searchable('i.name')} LIKE ${pattern})`;
  });

  return (await manager.query(
    `SELECT i.id, i.ticker, i.name, i.type
     FROM instruments i
     WHERE i.type IS DISTINCT FROM ${param(CURRENCY_INSTRUMENT_TYPE)}
       AND ${termFilters.join(' AND ')}
     ORDER BY
       lower(i.ticker) = lower(${param(terms.join(' '))}) DESC,
       ${searchable('i.ticker')} LIKE ${searchable(param(escapeLike(terms[0])))} || '%' DESC,
       i.ticker
     LIMIT ${param(limit)}`,
    params,
  )) as Instrument[];
};
