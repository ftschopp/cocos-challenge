/** The provided data only has these two types. */
export type InstrumentType = 'ACCIONES' | 'MONEDA';

/** Instrument type of the peso (ARS), the account's cash. */
export const CURRENCY_INSTRUMENT_TYPE = 'MONEDA' satisfies InstrumentType;

/** Pesos move through CASH_IN / CASH_OUT transfers; they're never bought or sold. */
export const isTradable = (instrument: { type: InstrumentType }): boolean =>
  instrument.type !== CURRENCY_INSTRUMENT_TYPE;
