import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the @/ and @test/ aliases from tsconfig.json; inline projects inherit it.
  resolve: { tsconfigPaths: true },
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'e2e',
          include: ['test/**/*.e2e.test.ts'],
          environment: 'node',
          // Starts Postgres with Testcontainers (needs Docker) and loads database.sql.
          globalSetup: ['test/helpers/global-setup.ts'],
          setupFiles: ['test/helpers/setup.ts'],
          // Every file shares one database, reset before each test.
          fileParallelism: false,
          hookTimeout: 120_000,
          testTimeout: 30_000,
        },
      },
    ],
  },
});
