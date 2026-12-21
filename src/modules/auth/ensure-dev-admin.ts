/**
 * Makes the shared local admin able to sign in on THIS machine.
 *
 * The password hash includes PASSWORD_PEPPER. A database copied from another
 * computer still says "Email or password is wrong" until the hash is rewritten
 * with the pepper this API uses to verify login. Development only.
 *
 * Safe to run more than once: if Makeen@123 already verifies, nothing is changed.
 */
import { hashPassword, verifyPassword } from '../../common/crypto/password';

export const DEV_ADMIN_EMAIL = 'ask@makeenenergy.com';
export const DEV_ADMIN_PASSWORD = 'Makeen@123';
const NAME = 'Achanta Sai Kishore';
const CODE = 'ASK';

export type EnsureDevAdminResult = 'skipped' | 'already' | 'updated' | 'created';

export interface EnsureDevAdminDb {
  role: {
    findFirst(args: {
      where: { isAdmin: true };
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
  user: {
    findUnique(args: {
      where: { email: string } | { employeeCode: string };
      select: { id: true; passwordHash?: true; baseRoleId?: true };
    }): Promise<{ id: string; passwordHash?: string | null; baseRoleId?: string | null } | null>;
    update(args: {
      where: { id: string };
      data: {
        passwordHash: string;
        mustSetPassword: false;
        loginStatus: 'ACTIVE';
        workingStatus: 'WORKING';
        baseRoleId: string;
        tokenVersion: { increment: 1 };
      };
    }): Promise<unknown>;
    create(args: {
      data: {
        employeeCode: string;
        name: string;
        email: string;
        designation: string;
        workingStatus: 'WORKING';
        loginStatus: 'ACTIVE';
        passwordHash: string;
        mustSetPassword: false;
        baseRoleId: string;
      };
    }): Promise<unknown>;
  };
}

export async function ensureDevAdmin(
  db: EnsureDevAdminDb,
  pepper: string,
  nodeEnv: string | undefined,
): Promise<EnsureDevAdminResult> {
  if (nodeEnv === 'production') {
    throw new Error('Refusing to set the dev admin password when NODE_ENV=production.');
  }
  if (nodeEnv !== 'development') return 'skipped';
  if (pepper === '') throw new Error('PASSWORD_PEPPER is not set');

  const role = await db.role.findFirst({ where: { isAdmin: true }, select: { id: true } });
  if (!role) {
    throw new Error('No Admin role in this database yet. Run npm run db:seed first.');
  }

  const existing = await db.user.findUnique({
    where: { email: DEV_ADMIN_EMAIL },
    select: { id: true, passwordHash: true, baseRoleId: true },
  });
  const already =
    typeof existing?.passwordHash === 'string' &&
    (await verifyPassword(existing.passwordHash, DEV_ADMIN_PASSWORD, pepper));
  if (already && existing.baseRoleId === role.id) return 'already';

  const passwordHash = await hashPassword(DEV_ADMIN_PASSWORD, pepper);
  if (existing) {
    await db.user.update({
      where: { id: existing.id },
      data: {
        passwordHash,
        mustSetPassword: false,
        loginStatus: 'ACTIVE',
        workingStatus: 'WORKING',
        baseRoleId: role.id,
        tokenVersion: { increment: 1 },
      },
    });
    await assertDevAdminPassword(db, pepper);
    return 'updated';
  }

  const codeTaken = await db.user.findUnique({
    where: { employeeCode: CODE },
    select: { id: true },
  });
  await db.user.create({
    data: {
      employeeCode: codeTaken ? 'MEI-ASK' : CODE,
      name: NAME,
      email: DEV_ADMIN_EMAIL,
      designation: 'Admin',
      workingStatus: 'WORKING',
      loginStatus: 'ACTIVE',
      passwordHash,
      mustSetPassword: false,
      baseRoleId: role.id,
    },
  });
  await assertDevAdminPassword(db, pepper);
  return 'created';
}

async function assertDevAdminPassword(db: EnsureDevAdminDb, pepper: string): Promise<void> {
  const saved = await db.user.findUnique({
    where: { email: DEV_ADMIN_EMAIL },
    select: { id: true, passwordHash: true, baseRoleId: true },
  });
  const ok =
    typeof saved?.passwordHash === 'string' &&
    (await verifyPassword(saved.passwordHash, DEV_ADMIN_PASSWORD, pepper));
  if (!ok) {
    throw new Error(
      `Admin password rewrite did not stick for ${DEV_ADMIN_EMAIL}. Login would still fail.`,
    );
  }
}
