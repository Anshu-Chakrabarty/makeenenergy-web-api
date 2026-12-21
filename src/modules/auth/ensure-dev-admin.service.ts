import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.service';
import { ensureDevAdmin } from './ensure-dev-admin';

/**
 * Repair the local admin hash with the same pepper login uses, before the API
 * accepts traffic. `npm run start:dev` is not the only way this process starts.
 */
@Injectable()
export class EnsureDevAdminService implements OnApplicationBootstrap {
  private readonly logger = new Logger('EnsureDevAdmin');

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly prisma: PrismaService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    if (this.env.NODE_ENV !== 'development') return;
    const result = await ensureDevAdmin(this.prisma, this.env.PASSWORD_PEPPER, this.env.NODE_ENV);
    if (result === 'already') {
      this.logger.log('Admin sign-in already works for ask@makeenenergy.com.');
      return;
    }
    if (result === 'updated') {
      this.logger.log('Updated the admin password for ask@makeenenergy.com.');
      return;
    }
    if (result === 'created') {
      this.logger.log('Created the admin sign-in for ask@makeenenergy.com.');
    }
  }
}
