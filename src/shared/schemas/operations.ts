// MAKEEN domain contract — identical copy in api/src/shared and web/src/shared.
// Edit both copies together; CI (contract.yml) fails if they differ. See DECISIONS D-49.

import { z } from 'zod';
import {
  AUDIT_FREQUENCIES,
  AUDIT_TYPES,
  EQUIPMENT_TYPES,
  LICENCE_CATEGORIES,
  LICENCE_TYPES,
  OBSERVATION_STATUSES,
  PLANT_STATUSES,
  RENEWAL_FREQUENCIES,
  VOLUME_TYPES,
  type EquipmentType,
} from '../enums';
import { financialYearOf, isIsoDate, istToday } from '../ist';
import {
  CHECK_STATUSES,
  LICENCE_STATUSES,
  OBSERVATION_URGENCIES,
} from '../rules/operations';
import { FIELD_MESSAGES, decimalValue, intValue, textValue } from './field-values';
import { gridQueryShape, type GridFieldMap } from './grid';
import { lastExactThreeMonthsRange } from './insights';

export const OPERATIONS_MESSAGES = {
  plantNameRequired: 'Enter the plant name.',
  plantAddressRequired: 'Enter the plant address.',
  plantCodeRequired: 'Enter the plant code (letters, numbers and -).',
  managerRequired: 'Select person',
  contractDateRequired: 'Enter the contract date (dd-mm-yyyy).',
  periodRequired: 'Enter the period of contract, 1 to 50 years.',
  extensionRange: 'Enter 0 to 50 years.',
  plantNameTaken: 'A plant with this name already exists.',
  plantCodeTaken: 'A plant with this code already exists.',
  userHasNoRole: 'This person has no role yet. Give them one in People first.',
  deleteReasonRequired: 'Type the reason for deleting the plant.',
  plantNotFound: 'Plant not found.',
  fyInvalid: 'Please select financial year (e.g. 2026-27).',
  fyDuplicate: 'Each year can appear only once in this list.',
  headingRequired: 'Enter a heading.',
  auditNotFound: 'Audit not found.',
  auditPlantRequired: 'Please select plant.',
  auditTypeRequired: 'Please select audit type.',
  auditFrequencyRequired: 'Please select audit frequency.',
  recommendationsRequired: 'Please enter total recommendations.',
  recommendationsWhole: 'Please enter a whole number for total recommendations.',
  recommendationsNonnegative: 'Total recommendations cannot be negative.',
  recommendationsTooLarge: 'Please enter 100,000 or fewer for total recommendations.',
  startRequired: 'Please enter start date (dd-mm-yyyy).',
  startInvalid: 'Please enter a valid start date (dd-mm-yyyy).',
  endRequired: 'Please enter end date (dd-mm-yyyy).',
  endInvalid: 'Please enter a valid end date (dd-mm-yyyy).',
  endBeforeStart: 'Please enter an end date on or after the start date.',
  dateOutsideWindow:
    'Please enter a start date within the last 3 months, up to today (dd-mm-yyyy).',
  revisedBeforeTarget:
    'Please enter a revised target date on or after the target date (dd-mm-yyyy).',
  observationStatusRequired: 'Please select status.',
  targetDateInvalid: 'Please enter a valid target date (dd-mm-yyyy).',
  revisedTargetDateInvalid: 'Please enter a valid revised target date (dd-mm-yyyy).',
  observationNotFound: 'This observation no longer exists. Reload the audit.',
  licenceNotFound: 'License not found.',
  licenceTypeWrongTab: 'Choose a license type of this tab.',
  licenceTypeRequired: 'Please select license type.',
  itemRequired: 'Please select title.',
  itemWrongType: 'This title / item does not belong to the chosen license type.',
  renewalFrequencyRequired: 'Please select renewal frequency.',
  remindBeforeRequired: 'Please select remind before.',
  remindUsersRequired: 'Please select at least one user to remind.',
  dueRemindRequired: 'Enter the Due remind-before days (0–3650).',
  expiredVisibleRequired: 'Enter how many days Expired rows stay visible (0–3650).',
  stale: 'Someone else saved this record. Reload it and try again.',
  fileType: 'Upload a PDF, JPG, PNG or XLSX file of at most 10 MB.',
  imageType: 'Upload a JPG or PNG image of at most 10 MB.',
} as const;

/** Date-picker rejections on the License and Audit forms (paths match form error keys). */
export function operationsDateInvalidMessage(path: string): string {
  if (path === 'endDate') return OPERATIONS_MESSAGES.endInvalid;
  if (path === 'startDate') return OPERATIONS_MESSAGES.startInvalid;
  if (path.endsWith('revisedTargetDate')) return OPERATIONS_MESSAGES.revisedTargetDateInvalid;
  if (path.endsWith('targetDate')) return OPERATIONS_MESSAGES.targetDateInvalid;
  return OPERATIONS_MESSAGES.startInvalid;
}

const required = (message: string) => z.string({ error: message }).trim().min(1, message);
const isoDate = (message: string, invalidMessage: string = FIELD_MESSAGES.dateInvalid) =>
  z
    .string({ error: message })
    .trim()
    .min(1, message)
    .refine((v) => isIsoDate(v), invalidMessage);
const optionalDate = (invalidMessage: string = FIELD_MESSAGES.dateInvalid) =>
  z
    .string()
    .nullable()
    .optional()
    .transform((v, ctx): string | null => {
      if (v === null || v === undefined || v.trim() === '') return null;
      if (!isIsoDate(v.trim())) {
        ctx.addIssue({ code: 'custom', message: invalidMessage });
        return z.NEVER;
      }
      return v.trim();
    });

/** India FY label `2026-27`: the second part is the next year (D-36). */
export function isFinancialYear(v: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  return m !== null && (Number(m[1]) + 1) % 100 === Number(m[2]);
}

/** FY dropdown: the current FY and the 5 before it, newest first (D-36). */
export function financialYearOptions(today: string = istToday()): string[] {
  const start = Number(financialYearOf(today).slice(0, 4));
  return [0, 1, 2, 3, 4, 5].map(
    (i) => `${String(start - i)}-${String((start - i + 1) % 100).padStart(2, '0')}`,
  );
}

function fyLabel(startYear: number): string {
  return `${String(startYear)}-${String((startYear + 1) % 100).padStart(2, '0')}`;
}

/**
 * Audit FY filter: every year from the earliest FY in the loaded data through the current FY
 * (and any later FY already stored), newest first. A fresh database starts at its own first FY.
 */
export function financialYearOptionsFromData(
  earliestFy: string | null | undefined,
  latestFy: string | null | undefined = null,
  today: string = istToday(),
): string[] {
  const currentStart = Number(financialYearOf(today).slice(0, 4));
  const dataStart =
    earliestFy && isFinancialYear(earliestFy) ? Number(earliestFy.slice(0, 4)) : currentStart;
  const dataEnd =
    latestFy && isFinancialYear(latestFy) ? Number(latestFy.slice(0, 4)) : currentStart;
  const end = Math.max(currentStart, dataEnd);
  const start = Math.min(dataStart, end);
  const years: string[] = [];
  for (let year = end; year >= start; year -= 1) years.push(fyLabel(year));
  return years;
}

const fy = () =>
  z
    .string({ error: OPERATIONS_MESSAGES.fyInvalid })
    .refine(isFinancialYear, OPERATIONS_MESSAGES.fyInvalid);

// ───────────────────────────────────────────── Plant master (PLT-C1…C12)

const plantCode = z
  .string({ error: OPERATIONS_MESSAGES.plantCodeRequired })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,19}$/, OPERATIONS_MESSAGES.plantCodeRequired);

/** Create / edit a plant (Admin). Start and end dates are computed, never sent (PLT-C9, C10). */
export const plantSaveSchema = z.object({
  name: required(OPERATIONS_MESSAGES.plantNameRequired).max(120, FIELD_MESSAGES.tooLong(120)),
  address: required(OPERATIONS_MESSAGES.plantAddressRequired).max(400, FIELD_MESSAGES.tooLong(400)),
  code: plantCode,
  managerId: z.uuid({ error: OPERATIONS_MESSAGES.managerRequired }),
  userIds: z.array(z.uuid()).max(200).default([]),
  contractDate: isoDate(OPERATIONS_MESSAGES.contractDateRequired),
  periodYears: z.coerce
    .number({ error: OPERATIONS_MESSAGES.periodRequired })
    .int(OPERATIONS_MESSAGES.periodRequired)
    .min(1, OPERATIONS_MESSAGES.periodRequired)
    .max(50, OPERATIONS_MESSAGES.periodRequired),
  extensionYears: z
    .union([z.number(), z.string()])
    .nullable()
    .optional()
    .transform((v, ctx): number | null => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 50) {
        ctx.addIssue({ code: 'custom', message: OPERATIONS_MESSAGES.extensionRange });
        return z.NEVER;
      }
      return n;
    }),
  status: z.enum(PLANT_STATUSES, { error: FIELD_MESSAGES.option }),
  gstNumber: textValue(20),
  fmCoordinator: textValue(160),
  zonalManager: textValue(160),
  officer1: textValue(160),
  officer2: textValue(160),
  financeOfficer: textValue(160),
  safetyOfficer: textValue(160),
});
export type PlantSaveInput = z.infer<typeof plantSaveSchema>;

export const plantDeleteSchema = z.object({
  reason: required(OPERATIONS_MESSAGES.deleteReasonRequired).max(500, FIELD_MESSAGES.tooLong(500)),
});

export const plantQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(PLANT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type PlantQuery = z.infer<typeof plantQuerySchema>;

const volumeRow = z.object({
  type: z.enum(VOLUME_TYPES),
  fy: fy(),
  volumeMt: decimalValue('mt', 3).refine((v) => v !== null, FIELD_MESSAGES.number),
});

const equipmentRow = z.object({
  quantity: intValue().transform((v) => v ?? 0),
  note: textValue(300),
  serialNumbers: textValue(300),
});

/** Plant details (PLT-D1…D18) — Plant Manager. */
export const plantDetailsSchema = z
  .object({
    capacity: decimalValue('mt', 3),
    production: decimalValue('mt', 3),
    volumes: z.array(volumeRow).max(60).default([]),
    equipment: z
      .object(
        Object.fromEntries(
          EQUIPMENT_TYPES.map((e) => [
            e,
            equipmentRow.default({ quantity: 0, note: null, serialNumbers: null }),
          ]),
        ) as Record<EquipmentType, z.ZodDefault<typeof equipmentRow>>,
      )
      .default({} as never),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.volumes.forEach((row, i) => {
      const k = `${row.type}|${row.fy}`;
      if (seen.has(k))
        ctx.addIssue({
          code: 'custom',
          path: ['volumes', i, 'fy'],
          message: OPERATIONS_MESSAGES.fyDuplicate,
        });
      seen.add(k);
    });
  });
export type PlantDetailsInput = z.infer<typeof plantDetailsSchema>;

/** Plant activity (PLT-D19): heading, description; images are uploaded to it afterwards. */
export const plantActivitySchema = z.object({
  heading: required(OPERATIONS_MESSAGES.headingRequired).max(200, FIELD_MESSAGES.tooLong(200)),
  description: textValue(5000),
});

// ───────────────────────────────────────────── Audit (AUD-H1…H8, AUD-O1…O10)

const observationSchema = z.object({
  /** Present for a saved observation; absent for a new one. */
  id: z.uuid().optional(),
  subGroupCode: textValue(40),
  checklistRef: textValue(80),
  particular: textValue(500),
  observation: textValue(2000),
  recommendation: textValue(2000),
  actionPlan: textValue(2000),
  targetDate: optionalDate(OPERATIONS_MESSAGES.targetDateInvalid),
  revisedTargetDate: optionalDate(OPERATIONS_MESSAGES.revisedTargetDateInvalid),
  status: z.enum(OBSERVATION_STATUSES, { error: OPERATIONS_MESSAGES.observationStatusRequired }),
});
export type ObservationInput = z.infer<typeof observationSchema>;

function checkDates(
  v: { startDate?: string | null; endDate?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (v.startDate && v.endDate && v.endDate < v.startDate)
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: OPERATIONS_MESSAGES.endBeforeStart,
    });
}

export const auditSaveSchema = z
  .object({
    version: z.number().int().min(1).optional(),
    plantId: z.uuid({ error: OPERATIONS_MESSAGES.auditPlantRequired }),
    auditType: z.enum(AUDIT_TYPES, { error: OPERATIONS_MESSAGES.auditTypeRequired }),
    frequency: z.enum(AUDIT_FREQUENCIES, { error: OPERATIONS_MESSAGES.auditFrequencyRequired }),
    fy: fy().refine((v) => financialYearOptions().includes(v), OPERATIONS_MESSAGES.fyInvalid),
    totalRecommendations: z.coerce
      .number({ error: OPERATIONS_MESSAGES.recommendationsRequired })
      .int(OPERATIONS_MESSAGES.recommendationsWhole)
      .min(0, OPERATIONS_MESSAGES.recommendationsNonnegative)
      .max(100_000, OPERATIONS_MESSAGES.recommendationsTooLarge),
    startDate: isoDate(OPERATIONS_MESSAGES.startRequired, OPERATIONS_MESSAGES.startInvalid),
    endDate: isoDate(OPERATIONS_MESSAGES.endRequired, OPERATIONS_MESSAGES.endInvalid),
    observations: z.array(observationSchema).max(500).default([]),
  })
  .superRefine((v, ctx) => {
    checkDates(v, ctx);
    // New audits only (no version): Start must sit in the last-3-months window through today.
    // End date is chosen by the user (on or after Start, checked above); it may fall after today.
    // Existing audits keep their historical dates so edits do not break.
    if (v.version === undefined) {
      const window = lastExactThreeMonthsRange();
      if (v.startDate < window.from || v.startDate > window.to) {
        ctx.addIssue({
          code: 'custom',
          path: ['startDate'],
          message: OPERATIONS_MESSAGES.dateOutsideWindow,
        });
      }
      const allowedFy = new Set([financialYearOf(window.from), financialYearOf(window.to)]);
      if (!allowedFy.has(v.fy)) {
        ctx.addIssue({
          code: 'custom',
          path: ['fy'],
          message: OPERATIONS_MESSAGES.fyInvalid,
        });
      }
    }
    v.observations.forEach((o, i) => {
      if (o.targetDate && o.revisedTargetDate && o.revisedTargetDate < o.targetDate)
        ctx.addIssue({
          code: 'custom',
          path: ['observations', i, 'revisedTargetDate'],
          message: OPERATIONS_MESSAGES.revisedBeforeTarget,
        });
    });
  });
export type AuditSaveInput = z.infer<typeof auditSaveSchema>;

/** Audit table filters (BTN-P6): plant, audit, FY, status of its observations. */
export const AUDIT_STATUS_FILTERS = ['OVERDUE', 'PENDING', 'COMPLIED'] as const;

/** Columns of the Audit grid that can be filtered and sorted. */
export const AUDIT_GRID_FIELDS = {
  plant: { kind: 'text', label: 'Plant name' },
  auditType: { kind: 'text', label: 'Audit' },
  fy: { kind: 'text', label: 'FY' },
  frequency: { kind: 'text', label: 'Frequency' },
  startDate: { kind: 'date', label: 'Start date' },
  endDate: { kind: 'date', label: 'End date' },
  attachment: { kind: 'text', label: 'Attachment' },
  status: { kind: 'text', label: 'Status', sortable: false },
  urgency: { kind: 'enum', options: OBSERVATION_URGENCIES, label: 'Observations' },
} as const satisfies GridFieldMap;
export type AuditGridField = keyof typeof AUDIT_GRID_FIELDS;

export const auditQuerySchema = z.object({
  ...gridQueryShape(AUDIT_GRID_FIELDS),
  plantId: z.uuid().optional(),
  auditType: z.enum(AUDIT_TYPES).optional(),
  fy: fy().optional(),
  status: z.enum(AUDIT_STATUS_FILTERS).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type AuditQuery = z.infer<typeof auditQuerySchema>;
export type AuditFilter = Omit<AuditQuery, 'page' | 'pageSize'>;
export const auditExportSchema = auditQuerySchema
  .omit({ page: true, pageSize: true })
  .extend({ format: z.enum(['xlsx', 'pdf']) });

// ───────────────────────────────────────────── Licences (LIC-F1…F12)

export const licenceSaveSchema = z
  .object({
    version: z.number().int().min(1).optional(),
    plantId: z.uuid({ error: OPERATIONS_MESSAGES.auditPlantRequired }),
    licenceType: z.enum(LICENCE_TYPES, { error: OPERATIONS_MESSAGES.licenceTypeRequired }),
    itemId: z.uuid({ error: OPERATIONS_MESSAGES.itemRequired }),
    docRef: textValue(80),
    notes: textValue(1000),
    startDate: optionalDate(OPERATIONS_MESSAGES.startInvalid),
    endDate: optionalDate(OPERATIONS_MESSAGES.endInvalid),
    frequency: z.enum(RENEWAL_FREQUENCIES, { error: OPERATIONS_MESSAGES.renewalFrequencyRequired }),
    remindBeforeDays: z.coerce
      .number({ error: OPERATIONS_MESSAGES.remindBeforeRequired })
      .int(OPERATIONS_MESSAGES.remindBeforeRequired)
      .min(0, OPERATIONS_MESSAGES.remindBeforeRequired)
      .max(3650, FIELD_MESSAGES.atMost(3650)),
    remindUserIds: z
      .array(z.uuid())
      .min(1, OPERATIONS_MESSAGES.remindUsersRequired)
      .max(50)
      .transform((ids) => [...new Set(ids)]),
  })
  .superRefine(checkDates);
export type LicenceSaveInput = z.infer<typeof licenceSaveSchema>;

export const LICENCE_TYPE_FILTERS = [...LICENCE_TYPES, 'INTERNAL_TESTING'] as const;
export type LicenceTypeFilter = (typeof LICENCE_TYPE_FILTERS)[number];

/** Types grouped under the "Internal Testing" filter option. */
export const INTERNAL_TESTING_LICENCE_TYPES: readonly (typeof LICENCE_TYPES)[number][] = [
  'SAFETY_CALIBRATION',
  'ELECTRICAL_CALIBRATION',
  'MAINTENANCE_CALIBRATION',
];

/** Columns of the License Management grid that can be filtered and sorted. */
export const LICENCE_GRID_FIELDS = {
  plant: { kind: 'text', label: 'Plant name' },
  licenceType: { kind: 'text', label: 'License type' },
  item: { kind: 'text', label: 'Title / item' },
  docRef: { kind: 'text', label: 'Doc reference' },
  startDate: { kind: 'date', label: 'Start date' },
  endDate: { kind: 'date', label: 'End date' },
  frequency: { kind: 'text', label: 'Frequency' },
  status: { kind: 'enum', options: LICENCE_STATUSES, label: 'Status', sortable: false },
} as const satisfies GridFieldMap;
export type LicenceGridField = keyof typeof LICENCE_GRID_FIELDS;

/** Licences table filters (BTN-P7): optional category, plant, licence type, status, plus grid filters/search/sort. */
export const licenceQuerySchema = z.object({
  ...gridQueryShape(LICENCE_GRID_FIELDS),
  category: z.enum(LICENCE_CATEGORIES).optional(),
  plantId: z.uuid().optional(),
  licenceType: z.enum(LICENCE_TYPE_FILTERS).optional(),
  status: z.enum(LICENCE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type LicenceQuery = z.infer<typeof licenceQuerySchema>;
export type LicenceFilter = Omit<LicenceQuery, 'page' | 'pageSize'>;
export const licenceExportSchema = licenceQuerySchema
  .omit({ page: true, pageSize: true })
  .extend({ format: z.enum(['xlsx', 'pdf']) });

export const remindOptionsQuerySchema = z.object({ plantId: z.uuid() });

/** Admin settings for License Due window and Expired row visibility. */
export const licenceSettingSchema = z.object({
  dueRemindBeforeDays: z.coerce
    .number({ error: OPERATIONS_MESSAGES.dueRemindRequired })
    .int(OPERATIONS_MESSAGES.dueRemindRequired)
    .min(0, OPERATIONS_MESSAGES.dueRemindRequired)
    .max(3650, FIELD_MESSAGES.atMost(3650)),
  expiredVisibleDays: z.coerce
    .number({ error: OPERATIONS_MESSAGES.expiredVisibleRequired })
    .int(OPERATIONS_MESSAGES.expiredVisibleRequired)
    .min(0, OPERATIONS_MESSAGES.expiredVisibleRequired)
    .max(3650, FIELD_MESSAGES.atMost(3650)),
});
export type LicenceSetting = z.infer<typeof licenceSettingSchema>;

// ───────────────────────────────────────────── Review Check (RC-1…RC-3)

export const reviewCheckQuerySchema = z.object({
  plantId: z.uuid().optional(),
  status: z.enum(CHECK_STATUSES).optional(),
});
export type ReviewCheckFilter = z.infer<typeof reviewCheckQuerySchema>;
export const reviewCheckExportSchema = reviewCheckQuerySchema.extend({
  format: z.enum(['xlsx', 'pdf']),
});

