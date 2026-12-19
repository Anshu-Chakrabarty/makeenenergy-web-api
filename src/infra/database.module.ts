import { Global, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import pg from 'pg';
import { ENV } from '../config/config.module';
import type { Env } from '../config/env.schema';
import { PG_SESSION_OPTIONS } from './pg-session';

/** Injection token for the shared node-postgres pool (Prisma's pg adapter reuses it from Phase 2). */
export const DB_POOL = Symbol('DB_POOL');

@Global()
@Module({
  providers: [
    {
      provide: DB_POOL,
      inject: [ENV],
      useFactory: (env: Env): pg.Pool => {
        const pool = new pg.Pool({
          connectionString: env.DATABASE_URL,
          max: 10,
          idleTimeoutMillis: 30_000,
          connectionTimeoutMillis: Math.max(env.READINESS_TIMEOUT_MS, 10_000),
          // Hosted Postgres / NAT silently drops idle TCP connections; keep-alive stops that.
          keepAlive: true,
          keepAliveInitialDelayMillis: 10_000,
          application_name: 'makeen-api',
          options: PG_SESSION_OPTIONS,
        });
        // An idle client that loses its connection emits here; the pool discards it and
        // opens a new one on demand. Without a listener the error would crash the process.
        pool.on('error', (err) => {
          new Logger('DatabasePool').warn(`Idle database connection lost: ${err.message}`);
        });
        return pool;
      },
    },
  ],
  exports: [DB_POOL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(DB_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
