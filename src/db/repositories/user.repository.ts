import type { EntityManager } from 'typeorm';
import { type User, UserEntity } from '@/db/entities/user';

export const findUserById = (manager: EntityManager, id: number): Promise<User | null> =>
  manager.findOneBy(UserEntity, { id });

/**
 * SELECT ... FOR UPDATE on the user's row. Taken at the start of every order
 * placement, so a user's orders run one at a time.
 */
export const lockUser = (manager: EntityManager, id: number): Promise<User | null> =>
  manager.findOne(UserEntity, { where: { id }, lock: { mode: 'pessimistic_write' } });
