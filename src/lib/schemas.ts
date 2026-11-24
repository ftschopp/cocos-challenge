import { z } from 'zod';
import { PG_INT_MAX } from '@/db/limits';

/** A positive integer id taken from a path parameter (always a string). */
export const idPathParam = z
  .string()
  .regex(/^[1-9]\d*$/, 'must be a positive integer')
  .transform(Number)
  .pipe(z.number().max(PG_INT_MAX));
