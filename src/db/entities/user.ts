import { EntitySchema } from 'typeorm';

export type User = {
  id: number;
  email: string | null;
  accountNumber: string | null;
};

export const UserEntity = new EntitySchema<User>({
  name: 'User',
  tableName: 'users',
  columns: {
    id: { type: 'int', primary: true, generated: 'increment' },
    email: { type: 'varchar', length: 255, nullable: true },
    // database.sql creates columns unquoted, so Postgres stores them lowercased.
    accountNumber: { name: 'accountnumber', type: 'varchar', length: 20, nullable: true },
  },
});
