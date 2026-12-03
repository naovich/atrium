import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { drizzle as postgresDrizzle } from 'drizzle-orm/postgres-js';
import type { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';

@Injectable()
export class Storage implements OnApplicationShutdown {
  client?: ReturnType<typeof postgres>;
  testClient?: PGlite;
  db: Promise<ReturnType<typeof postgresDrizzle>>;
  constructor() {
    this.db = this.connect();
  }
  private async connect(): Promise<ReturnType<typeof postgresDrizzle>> {
    if (process.env.NODE_ENV === 'test' && process.env.ATRIUM_TEST_DB === 'memory') {
      const [{ PGlite }, { drizzle: devDrizzle }, { migrate }] = await Promise.all([
        import('@electric-sql/pglite'), import('drizzle-orm/pglite'), import('drizzle-orm/pglite/migrator'),
      ]);
      this.testClient = new PGlite();
      const testDb = devDrizzle(this.testClient);
      await migrate(testDb, { migrationsFolder:'drizzle' });
      // Both adapters support the PostgreSQL query-builder operations used by this module.
      return testDb as unknown as ReturnType<typeof postgresDrizzle>;
    }
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is required');
    this.client = postgres(url, { max:5 });
    return postgresDrizzle(this.client);
  }
  async onApplicationShutdown() {
    await this.client?.end();
    await this.testClient?.close();
  }
}

