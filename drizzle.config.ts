import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
export default defineConfig({
  dialect: 'postgresql', schema: ['./api/schema.ts', './api/watch-schema.ts'], out: './drizzle',
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://atrium:atrium-dev@127.0.0.1:5432/atrium' },
});
