import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { drizzle as postgresDrizzle } from 'drizzle-orm/postgres-js';
import { migrate as postgresMigrate } from 'drizzle-orm/postgres-js/migrator';
import type { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';
import { projects } from './schema';

const testProjects=[{
  id:'7bdf375d-58c5-476b-ae95-7c4c117cd4bb',name:'Projet de test pour assistants',
  description:'Projet de démonstration isolé.',
},{
  id:'8bd9b69e-af11-4667-90b6-7042e67ceaae',name:'Projet de test pour comptes nominatifs',
  description:'Fixture isolée des autres parcours.',
}];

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
      await testDb.insert(projects).values(testProjects);
      // Both adapters support the PostgreSQL query-builder operations used by this module.
      return testDb as unknown as ReturnType<typeof postgresDrizzle>;
    }
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is required');
    this.client = postgres(url, { max:5, connect_timeout:8 });
    const db=postgresDrizzle(this.client);
    if(process.env.ATRIUM_MIGRATE_ON_START==='true')await postgresMigrate(db,{migrationsFolder:'drizzle'});
    if(process.env.NODE_ENV==='test'&&process.env.ATRIUM_TEST_DB==='postgres')await db.insert(projects).values(testProjects).onConflictDoNothing();
    return db;
  }
  async onApplicationShutdown() {
    await this.client?.end();
    await this.testClient?.close();
  }
}

