import type { Tx } from '../../prisma/prisma.service';
import {
  DEFAULT_LICENCE_SETTINGS,
  licenceSettingSchema,
  type LicenceSetting,
} from '../../shared';

export const LICENCE_SETTING_KEY = 'licences.settings';

/** Admin Due window and Expired visibility; defaults apply until the first save. */
export async function readLicenceSettings(tx: Tx): Promise<LicenceSetting> {
  const s = await tx.appSetting.findUnique({ where: { key: LICENCE_SETTING_KEY } });
  const parsed = licenceSettingSchema.safeParse(s?.value);
  return parsed.success
    ? parsed.data
    : {
        dueRemindBeforeDays: DEFAULT_LICENCE_SETTINGS.dueRemindBeforeDays,
        expiredVisibleDays: DEFAULT_LICENCE_SETTINGS.expiredVisibleDays,
      };
}
