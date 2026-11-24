// Applies db/migrations/*.sql in name order to DATABASE_URL.
// Every migration is idempotent (IF NOT EXISTS), so running it twice is safe.
// Usage: yarn db:migrate [001_indexes.sql]   (no argument = all files)
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (add it to .env)');
  process.exit(1);
}

const dir = new URL('../db/migrations/', import.meta.url);
const requested = process.argv.slice(2);
const files = (await readdir(dir))
  .filter((file) => file.endsWith('.sql'))
  .filter((file) => requested.length === 0 || requested.includes(file))
  .sort();

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  for (const file of files) {
    await client.query(await readFile(new URL(file, dir), 'utf8'));
    console.log(`applied ${file}`);
  }
} finally {
  await client.end();
}
