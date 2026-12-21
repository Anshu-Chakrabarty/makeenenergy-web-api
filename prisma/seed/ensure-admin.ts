/**
 * Makes the shared local admin able to sign in on THIS machine.
 *
 * The password hash includes PASSWORD_PEPPER. A database copied from another
 * computer still says "Email or password is wrong" until the hash is rewritten
 * with the pepper in this .env. Development only. Refuses NODE_ENV=production.
 *
 * Safe to run more than once: if Makeen@123 already verifies, nothing is changed.
 */
import { existsSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';
import { PG_SESSION_OPTIONS } from '../../src/infra/pg-session';
import { ensureDevAdmin } from '../../src/modules/auth/ensure-dev-admin';

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`${name} is not set`);
  return value;
}

async function main(): Promise<void> {
  if (existsSync('.env')) process.loadEnvFile('.env');
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error('Refusing to set the dev admin password when NODE_ENV=production.');
  }

  const url = process.env['MIGRATE_DATABASE_URL'] ?? required('DATABASE_URL');
  const pepper = required('PASSWORD_PEPPER');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, options: PG_SESSION_OPTIONS }),
  });

  try {
    const result = await ensureDevAdmin(prisma, pepper, process.env['NODE_ENV'] ?? 'development');
    if (result === 'already') {
      console.log('Admin sign-in already works for ask@makeenenergy.com.');
      return;
    }
    if (result === 'updated') {
      console.log('Updated the admin password for ask@makeenenergy.com.');
      return;
    }
    if (result === 'created') {
      console.log('Created the admin sign-in for ask@makeenenergy.com.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
