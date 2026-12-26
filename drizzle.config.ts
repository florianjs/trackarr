import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './server/db/schema.ts',
  out: './server/db/migrations',
  dialect: 'postgresql',
  // Views owned by the monitoring extension. The push would try to drop them,
  // which PostgreSQL refuses, and the update would stop there.
  tablesFilter: ['!pg_stat_statements', '!pg_stat_statements_info'],
  dbCredentials: {
    url:
      process.env.DATABASE_URL ||
      'postgres://tracker:tracker@localhost:5432/trackarr',
  },
});
