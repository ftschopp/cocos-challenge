import type { EntityManager } from 'typeorm';
import { vi } from 'vitest';
import type { Transaction } from '@/db/data-source';

/**
 * A transaction over `manager` that touches no database, for handler unit tests.
 * Its `commit`, `rollback` and `release` are spies, to check how the handler
 * ended it.
 */
export const fakeTransaction = (manager: EntityManager): Transaction => ({
  manager,
  commit: vi.fn(async () => {}),
  rollback: vi.fn(async () => {}),
  release: vi.fn(async () => {}),
});
