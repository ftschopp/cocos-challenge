import { describe, expect, it } from 'vitest';
import { isTradable } from './instrument';

describe('isTradable', () => {
  it('allows trading shares but not the peso', () => {
    expect(isTradable({ type: 'ACCIONES' })).toBe(true);
    expect(isTradable({ type: 'MONEDA' })).toBe(false);
  });
});
