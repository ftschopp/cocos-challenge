import { EntitySchema } from 'typeorm';
import type { InstrumentType } from '@/domain/instrument';

// database.sql declares every column nullable; the data has no NULLs, so the
// fields are typed as required.
export type Instrument = {
  id: number;
  ticker: string;
  name: string;
  type: InstrumentType;
};

export const InstrumentEntity = new EntitySchema<Instrument>({
  name: 'Instrument',
  tableName: 'instruments',
  columns: {
    id: { type: 'int', primary: true, generated: 'increment' },
    ticker: { type: 'varchar', length: 10 },
    name: { type: 'varchar', length: 255 },
    type: { type: 'varchar', length: 10 },
  },
});
