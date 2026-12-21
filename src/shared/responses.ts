// MAKEEN domain contract — identical copy in api/src/shared and web/src/shared.
// Edit both copies together; CI (contract.yml) fails if they differ. See DECISIONS D-49.

/**
 * Response shapes of the API, shared so the web app and the API cannot drift (the API's services
 * return exactly these types). Instants are ISO strings (UTC); display them with `shared/ist`.
 */
import type { Action, Capability, Module, ModuleSetting } from './access';
import type {
  AuditFrequency,
  AuditType,
  Department,
  EquipmentType,
  ExceptionStatus,
  LicenceCategory,
  LicenceType,
  LOGIN_STATUSES,
  NotificationCategory,
  NotificationEvent,
  SendChannel,
  SendState,
  ObservationStatus,
  OTP_CHANNELS,
  PlantOperatingStatus,
  PlantStatus,
  RenewalFrequency,
  ReportStatus,
  VolumeType,
  WORKING_STATUSES,
} from './enums';
import type { CheckStatus, LicenceStatus, ObservationUrgency } from './rules/operations';
import type { ExceptionLines } from './rules/daily-exception';
import type { ExceptionRowStatus } from './schemas/daily-exception';
import type { DailyMisDerived } from './rules/daily-mis';
import type { DailyMisValues } from './schemas/daily-mis';
import type { CumulativeDailySummary } from './rules/monthly-summary';
import type { CylinderGrid, InventoryValues, MonthlyMisValues } from './schemas/monthly-mis';
import type { ImportOutcome } from './schemas/keka';
import type { NoticeTopic } from './schemas/notifications';

type LoginStatus = (typeof LOGIN_STATUSES)[number];
type WorkingStatus = (typeof WORKING_STATUSES)[number];
type OtpChannel = (typeof OTP_CHANNELS)[number];

export interface RoleRef {
  id: string;
  name: string;
}

export interface PlantAccess {
  plantId: string;
  name: string;
  code: string;
  role: RoleRef;
}

/** POST /api/auth/login */
export interface SignInResponse {
  user: { id: string; name: string; email: string };
}

/** POST /api/auth/password/options */
export interface OtpChannelOption {
  channel: OtpChannel;
  /** Masked KEKA destination, e.g. 98XXXXXX21 / an***@makeenenergy.com. */
  destination: string;
}

/** POST /api/auth/password/otp */
export interface OtpSent {
  channel: OtpChannel;
  sentTo: string;
  expiresAt: string;
  /** e.g. "16-10-2026, 10:42 IST" */
  expiresAtIst: string;
}

/** GET /api/me */
export interface MeResponse {
  user: {
    id: string;
    employeeCode: string;
    name: string;
    email: string;
    /** Masked (SEC-12): e.g. 98XXXXXX21. */
    phone: string | null;
    /** Masked (SEC-12): e.g. XXXX-XXXX-4821. */
    aadhaar: string | null;
    designation: string;
    photoUrl: string | null;
    loginStatus: string;
    workingStatus: string;
    lastLoginAt: string | null;
  };
  role: RoleRef | null;
  isAdmin: boolean;
  plants: PlantAccess[];
  /** What the UI may show; the API enforces the same matrix on every request. */
  access: { modules: Record<Module, Capability[]>; actions: Action[] };
}

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** One row of the People table (PPL-T1…T11) and the User logins table (ULG-T1…T7). */
export interface PersonRow {
  id: string;
  name: string;
  employeeCode: string;
  email: string;
  /** Masked (SEC-12). */
  phone: string | null;
  /** Masked (SEC-12). */
  aadhaar: string | null;
  designation: string;
  department: Department;
  photoUrl: string | null;
  plants: { id: string; name: string; code: string; role: RoleRef }[];
  /** Base role (non-plant screens, D-11). */
  role: RoleRef | null;
  /** What the designation map offers for this person's designation (Assign dialog hint). */
  mappedRoles: RoleRef[];
  loginStatus: LoginStatus;
  workingStatus: WorkingStatus;
  lastLoginAt: string | null;
  /** False when the person has no role anywhere — an unmapped designation (PPL-4). */
  hasRole: boolean;
}

/** CARD-9 */
export interface PeopleCards {
  working: number;
  resigned: number;
  activeLogins: number;
  inactiveLogins: number;
}

export type PeoplePage = Page<PersonRow> & { cards: PeopleCards };

export interface RoleSummary {
  id: string;
  name: string;
  isStandard: boolean;
  isAdmin: boolean;
  /** People holding the role as base role or on any plant. */
  peopleCount: number;
  designations: string[];
}

export interface RoleDetail extends RoleSummary {
  version: number;
  modules: Record<Module, ModuleSetting>;
  actions: Record<Action, boolean>;
  /** “Logged with Admin name and time” (ROLE-8). */
  updatedBy: RoleRef | null;
  updatedAt: string;
}

export interface DesignationRow {
  designation: string;
  roles: RoleRef[];
  /** People in the KEKA data with this designation. */
  people: number;
}

export type ImportSource = 'CSV' | 'API';

export interface ImportRowResult {
  /** Row in the file (header = 1) or position in the API list. */
  row: number;
  employeeCode: string | null;
  name: string | null;
  outcome: ImportOutcome;
  /** Columns that change (labels as in the file). */
  changes: string[];
  errors: { field: string; message: string }[];
  notes: string[];
}

export interface ImportTotals {
  total: number;
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
}

export interface ImportReport {
  batchId: string;
  source: ImportSource;
  fileName: string | null;
  dryRun: boolean;
  finishedAt: string;
  totals: ImportTotals;
  rows: ImportRowResult[];
}

export interface PlantRef {
  id: string;
  name: string;
  code: string;
}

export interface PersonRef {
  id: string;
  name: string;
}

/** One row of the Daily MIS table (DMIS-T1…T11). Decimals are fixed-decimal strings. */
export interface DailyMisListRow {
  /** Null for a Not initiated plant-day (nothing saved). */
  id: string | null;
  plant: PlantRef;
  /** ISO date `yyyy-MM-dd`. */
  reportDate: string;
  /** F19 */
  physicalStock: string | null;
  /** F11 + F13 */
  bottlingDespatches: string | null;
  /** F15 */
  cylFilled142: number | null;
  /** F16 */
  cylFilled19: number | null;
  /** F62. Combined 5 kg, 35 kg, 47.5 kg and 425 kg count. */
  cylFilledOther: number | null;
  /** F61 */
  carouselsOperated: number | null;
  /** F20 */
  stockGainLoss: string | null;
  /** F39 */
  accuracyZero: string | null;
  status: ReportStatus | 'NOT_INITIATED';
  /** Set when the row was returned. Null on every other status. */
  returnReason: string | null;
  enteredBy: string;
  /**
   * Who must act next (D-144): Pending → the plant's Plant Manager(s), who approve it; Draft and
   * Returned → the person who entered it, who must finish or correct it; Approved → null.
   */
  pendingWith: string | null;
  /** Approver name on an Approved row; null otherwise. */
  approvedBy: string | null;
  /** Approved at (instant); null unless Approved. */
  approvedAt: string | null;
  /** Plant manager name for this plant (Waiting for on Pending rows). */
  plantManager: string | null;
  /** Last modified (instant). Null for Not initiated. */
  updatedAt: string | null;
}

/**
 * Totals of every row in the filter (not just the page). The Excel / PDF download prints exactly
 * these (BEV-6 / Phase 6 exit criterion — export totals = list totals, D-87).
 */
export interface DailyMisTotals {
  rows: number;
  bottlingDespatches: string;
  cylFilled142: number;
  cylFilled19: number;
  cylFilledOther: number;
  carouselsOperated: number;
  stockGainLoss: string;
  /** Average of F39 over rows that have it; null when none. */
  accuracyZeroAverage: string | null;
}

/** CARD-2: counts in the filter; Not initiated = plant-days with no Daily MIS row (D-18). */
export interface DailyMisCards {
  pending: number;
  approved: number;
  returned: number;
  draft: number;
  notInitiated: number;
}

export interface DailyMisPage extends Page<DailyMisListRow> {
  from: string;
  to: string;
  cards: DailyMisCards;
  totals: DailyMisTotals;
}

/** What the signed-in person may do with this row (the API enforces the same rules). */
export interface DailyMisPermissions {
  edit: boolean;
  approve: boolean;
  return: boolean;
  reopen: boolean;
  download: boolean;
}

export interface DailyMisRevisionRef {
  version: number;
  status: ReportStatus;
  savedAt: string;
  savedBy: PersonRef;
}

/** GET /api/daily-mis/:id — the whole report with its workflow and save history. */
export interface DailyMisDetail {
  id: string;
  version: number;
  plant: PlantRef;
  reportDate: string;
  status: ReportStatus;
  values: DailyMisValues;
  derived: DailyMisDerived;
  enteredBy: PersonRef;
  lastModifiedBy: PersonRef | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  approvedBy: PersonRef | null;
  approvedAt: string | null;
  returnedBy: PersonRef | null;
  returnedAt: string | null;
  returnReason: string | null;
  reopenedBy: PersonRef | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  /** Hours from first save to Approve (or now) — D-30. */
  waitingHours: number;
  /** Whole days from the first save, floored. The same number on every screen. */
  waitingDays: number;
  revisions: DailyMisRevisionRef[];
  can: DailyMisPermissions;
}

/** One saved version, read only (save history “View”). */
export interface DailyMisRevision extends DailyMisRevisionRef {
  values: DailyMisValues;
  derived: DailyMisDerived;
}

/** Approval queue row (APPR-Q1): Pending, newest first. */
export interface ApprovalQueueItem {
  id: string;
  module: 'DAILY_MIS' | 'MONTHLY_MIS';

  plant: PlantRef;
  /** ISO date `yyyy-MM-dd` (Daily) or month `yyyy-MM` (Monthly). */
  period: string;
  enteredBy: string;
  lastSavedAt: string;
  waitingHours: number;
  /** Whole days from the first save, floored. The same number on every screen. */
  waitingDays: number;
  version: number;
}

/** One row of the Monthly MIS table (MMIS-T1…T11, D-16). */
export interface MonthlyMisListRow {
  /** Null for a Not initiated plant-month (nothing saved). */
  id: string | null;
  plant: PlantRef;
  /** `yyyy-MM`. */
  month: string;
  /** S7 */
  totalProduction: string;
  /** S10 */
  totalShifts: number;
  /** F26 + F27 (kW) — null when neither is entered. */
  electricityUnits: string | null;
  /** F31 + F32 (litres) — null when neither is entered. */
  dieselConsumed: string | null;
  /** S8 */
  cylinderDespatches: string;
  /** S9 */
  ttLoading: string;
  status: ReportStatus | 'NOT_INITIATED';
  returnReason: string | null;
  enteredBy: string;
  approvedBy: string | null;
  /** Plant manager name for this plant (Waiting for on Pending rows). */
  plantManager: string | null;
  /** Null for Not initiated. */
  updatedAt: string | null;
}

/** Totals of the whole filter — the footer and the download print exactly these (D-87). */
export interface MonthlyMisTotals {
  rows: number;
  totalProduction: string;
  totalShifts: number;
  electricityUnits: string;
  dieselConsumed: string;
  cylinderDespatches: string;
  ttLoading: string;
}

/** CARD-3: Pending, Approved, Not started (plants with no row for the month). */
export interface MonthlyMisCards {
  pending: number;
  approved: number;
  returned: number;
  draft: number;
  notStarted: number;
}

export interface MonthlyMisPage extends Page<MonthlyMisListRow> {
  /** The month shown (`yyyy-MM`). */
  month: string;
  cards: MonthlyMisCards;
  totals: MonthlyMisTotals;
}

/** Per-day status for the Cumulative Daily Summary day strip. */
export type MonthlySummaryDayStatus =
  'APPROVED' | 'PENDING' | 'DRAFT' | 'RETURNED' | 'NONE' | 'UPCOMING';

export interface MonthlySummaryDay {
  /** `yyyy-MM-dd`. */
  date: string;
  status: MonthlySummaryDayStatus;
}

/** A. Cumulative Daily Summary (items 1–25) with how many days fed it. */
export interface MonthlySummaryView {
  items: CumulativeDailySummary;
  /** Approved Daily MIS rows counted. */
  approvedDays: number;
  daysInMonth: number;
  /** True once the Monthly MIS is Approved: the figures were frozen at approval (MMIS-R4). */
  frozen: boolean;
  /** One entry per calendar day in the month (day strip). */
  days: MonthlySummaryDay[];
}

/** GET /api/monthly-mis/:id */
export interface MonthlyMisDetail {
  id: string;
  version: number;
  plant: PlantRef;
  month: string;
  status: ReportStatus;
  summary: MonthlySummaryView;
  values: MonthlyMisValues;
  /** Item 47 = Σ 44–46. */
  trainingTotal: number;
  cylinders: CylinderGrid;
  inventory: InventoryValues;
  enteredBy: PersonRef;
  lastModifiedBy: PersonRef | null;
  createdAt: string;
  updatedAt: string;
  submittedAt: string | null;
  approvedBy: PersonRef | null;
  approvedAt: string | null;
  returnedBy: PersonRef | null;
  returnedAt: string | null;
  returnReason: string | null;
  reopenedBy: PersonRef | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  waitingHours: number;
  /** Whole days from the first save, floored. The same number on every screen. */
  waitingDays: number;
  can: DailyMisPermissions;
}

/** One row of the Daily Exceptions table (DEX-T1…T6): a saved report or a Not initiated day. */
export interface DailyExceptionListRow {
  /** Null for a Not initiated plant-day (nothing saved). */
  id: string | null;
  plant: PlantRef;
  reportDate: string;
  problemHighlight: string | null;
  status: ExceptionRowStatus;
  enteredBy: string | null;
  /** Plant manager name for this plant (Waiting for while the exception day is still open). */
  plantManager: string | null;
  updatedAt: string | null;
  /** Short plant note for a missed day (DEX-S7). */
  lapseNote: string | null;
}

/** CARD-4: in the filter; Submitted = Completed + Pending. */
export interface DailyExceptionCards {
  completed: number;
  submitted: number;
  pending: number;
  partial: number;
  notInitiated: number;
}

/** Lapse (DEX-S6, D-21): Not initiated, system counted — today, this month, this FY. */
export interface LapseCounts {
  /** Plants in scope with nothing saved for today (IST). */
  today: number;
  /** e.g. “November 2026” — days up to yesterday. */
  month: { label: string; days: number };
  /** e.g. “FY 2026-27” — days up to yesterday. */
  fy: { label: string; days: number };
}

export interface DailyExceptionPage extends Page<DailyExceptionListRow> {
  from: string;
  to: string;
  cards: DailyExceptionCards;
  lapse: LapseCounts;
}

/** A file that belongs to a record (FILE-1). Downloaded only through its record's endpoint. */
export interface AttachmentRef {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: PersonRef;
}

/** GET /api/daily-exceptions/:id */
export interface DailyExceptionDetail {
  id: string;
  version: number;
  plant: PlantRef;
  reportDate: string;
  plantStatus: PlantOperatingStatus | null;
  status: ExceptionStatus;
  problemHighlight: string | null;
  /** Old SQC report file name. The file itself was not in the export. */
  legacyFileName: string | null;
  lines: ExceptionLines;
  attachments: AttachmentRef[];
  enteredBy: PersonRef;
  lastModifiedBy: PersonRef | null;
  createdAt: string;
  updatedAt: string;
  can: { edit: boolean; upload: boolean; download: boolean };
}

// ───────────────────────────────────────────── Plant Operations (Phase 9)

/** A person to pick (manager, users, remind list). */
export interface PersonOption {
  id: string;
  name: string;
  designation: string;
}

/** One row of the Plant master table (PLT-T1…T9). */
export interface PlantRow {
  id: string;
  name: string;
  address: string;
  code: string;
  contractDate: string;
  startDate: string;
  endDate: string;
  periodYears: number;
  extensionYears: number | null;
  status: PlantStatus;
  plantKey: string;
  gstNumber: string | null;
  fmCoordinator: string | null;
  zonalManager: string | null;
  officer1: string | null;
  officer2: string | null;
  financeOfficer: string | null;
  safetyOfficer: string | null;
  manager: PersonRef;
}

/** CARD-8. */
export interface PlantCards {
  working: number;
  new: number;
  endingSoon: number;
  /** Names of the plants whose contract ends in 90 days (shown under the card). */
  endingSoonNames: string[];
}

export type PlantPage = Page<PlantRow> & { cards: PlantCards };

export interface PlantVolume {
  type: VolumeType;
  fy: string;
  volumeMt: string;
}

export interface PlantActivityView {
  id: string;
  heading: string;
  description: string | null;
  createdAt: string;
  createdBy: PersonRef | null;
  images: AttachmentRef[];
}

/** GET /api/plants/:id — the master record, its details, activities and contract files. */
export interface PlantDetailView {
  plant: PlantRow;
  users: PersonRef[];
  details: {
    capacity: string | null;
    production: string | null;
    volumes: PlantVolume[];
    equipment: Record<
      EquipmentType,
      { quantity: number; note: string | null; serialNumbers: string | null }
    >;
    updatedBy: PersonRef | null;
    updatedAt: string | null;
  };
  activities: PlantActivityView[];
  contractFiles: AttachmentRef[];
  can: { editMaster: boolean; editDetails: boolean; delete: boolean };
}

export interface ObservationCounts {
  complied: number;
  /** Pending, not overdue (includes Due in 7 days). */
  pending: number;
  dueSoon: number;
  overdue: number;
}

/** One row of the Audit table (AUD-T1…T8). */
export interface AuditRow {
  id: string;
  plant: PlantRef;
  auditType: AuditType;
  fy: string;
  frequency: AuditFrequency;
  startDate: string;
  endDate: string;
  attachment: AttachmentRef | null;
  counts: ObservationCounts;
  /** Most urgent observation colour (AUD-3); null when there are none. */
  urgency: ObservationUrgency | null;
}

/** CARD-6. */
export interface AuditCards {
  totalRecommendations: number;
  complied: number;
  pending: number;
  overdue: number;
}

export type AuditPage = Page<AuditRow> & {
  cards: AuditCards;
  /** FY labels from the earliest audit in scope through the current FY, newest first. */
  fyOptions: string[];
};

export interface ObservationView {
  id: string;
  code: string;
  subGroupCode: string | null;
  checklistRef: string | null;
  particular: string | null;
  observation: string | null;
  recommendation: string | null;
  actionPlan: string | null;
  targetDate: string | null;
  revisedTargetDate: string | null;
  status: ObservationStatus;
  urgency: ObservationUrgency;
}

/** GET /api/audits/:id — observations sorted Overdue → Due → Pending → Complied (AUD-3). */
export interface AuditDetail {
  id: string;
  version: number;
  plant: PlantRef;
  auditType: AuditType;
  frequency: AuditFrequency;
  fy: string;
  totalRecommendations: number;
  startDate: string;
  endDate: string;
  /** Old audit upload name. The file itself was not in the export. */
  legacyFileName: string | null;
  files: AttachmentRef[];
  observations: ObservationView[];
  createdBy: PersonRef | null;
  updatedAt: string;
  can: { edit: boolean; upload: boolean };
}

export interface LicenceItemOption {
  id: string;
  licenceType: LicenceType;
  title: string;
}

/** One row of a Licences table (LIC-T1…T9). */
export interface LicenceRow {
  id: string;
  plant: PlantRef;
  category: LicenceCategory;
  licenceType: LicenceType;
  item: { id: string; title: string };
  docRef: string | null;
  startDate: string | null;
  endDate: string | null;
  frequency: RenewalFrequency;
  remindBeforeDays: number;
  status: LicenceStatus;
}

/** CARD-7. */
export interface LicenceCards {
  total: number;
  active: number;
  expired: number;
  due: number;
  na: number;
  notInitiated: number;
}

export type LicencePage = Page<LicenceRow> & { cards: LicenceCards };

export interface LicenceDetail extends LicenceRow {
  version: number;
  notes: string | null;
  remindUsers: PersonRef[];
  files: AttachmentRef[];
  updatedAt: string;
  can: { edit: boolean; upload: boolean };
}

export interface StatusCounts {
  active: number;
  due: number;
  expired: number;
}

/** One plant on Review Check (RC-2). */
export interface ReviewCheckRow {
  plant: PlantRef;
  contractEnd: string;
  audit: ObservationCounts;
  statutory: StatusCounts;
  internal: StatusCounts;
  status: CheckStatus;
  /** Overdue observations + expired statutory licences + 1 when the contract has ended. */
  criticalItems: number;
}

export interface ReviewCheckPage {
  rows: ReviewCheckRow[];
  /** “As of” date used for every status (IST). */
  today: string;
}

// ───────────────────────────────────────────── Notifications (Phase 10)

/** One notice in the inbox, as the signed-in recipient sees it. */
export interface NoticeView {
  id: string;
  category: NotificationCategory;
  event: NotificationEvent | null;
  customCategory: string | null;
  /** Topic inferred from the linked record for inbox filtering. */
  topic: NoticeTopic;
  title: string;
  body: string;
  sender: PersonRef | null;
  plant: PlantRef | null;
  /** The exact row the notice refers to (NOTIF-2). */
  link: { entity: string; id: string } | null;
  createdAt: string;
  readAt: string | null;
  acknowledgedAt: string | null;
  canAcknowledge: boolean;
  canReply: boolean;
  reply: string | null;
  repliedAt: string | null;
  /** A reply to a note I sent (the “Replies” filter). */
  isReply: boolean;
}

/** Inbox counts by read state and topic (D-137). */
export interface InboxCards {
  all: number;
  unread: number;
  topics: Readonly<Record<NoticeTopic, number>>;
}

export type InboxPage = Page<NoticeView> & { cards: InboxCards };

export interface UnreadCount {
  unread: number;
}

/** Notification control row (NOTIF-C1, C2). */
export interface EventConfigRow {
  event: NotificationEvent;
  label: string;
  enabled: boolean;
  emailEnabled: boolean;
  receives: string;
  channel: string;
  /** The password OTP cannot be switched off (sign-in depends on it). */
  locked: boolean;
  /** Admin can choose the audience (MIS, Daily Exception, License, Audit). */
  recipientConfigurable: boolean;
  recipientAllRoles: boolean;
  recipientRoleIds: string[];
  recipientUserIds: string[];
  /** License only: also notify the remind list stored on each licence. */
  includeRemindList: boolean;
  updatedBy: PersonRef | null;
  updatedAt: string | null;
}

/** “Last sends” (NOTIF-C3). */
export interface SendLogRow {
  id: string;
  at: string;
  category: NotificationCategory;
  title: string;
  sentTo: string;
  recipientCount: number;
  channel: SendChannel;
  state: SendState;
  error: string | null;
  /** Event code when this send came from an official notice. */
  event: NotificationEvent | null;
}

export type SendLogPage = Page<SendLogRow>;

/** NOTIF-S8 preview. */
export interface CustomNoticePreview {
  recipientCount: number;
  /** First names, so the sender can check the audience. */
  sample: string[];
}

/** Result of one run of the daily IST job (NOTIF-J1). */
export interface DailyNoticeRun {
  date: string;
  licenceDue: number;
  licenceExpired: number;
  auditOverdue: number;
  /** Already raised before (same dedupe key) — not sent again. */
  alreadyRaised: number;
}

// ───────────────────────────────────────────── Dashboard, Management Review, Graphs (Phase 11)

/** CARD-1; a card is null when the module filter or a Hidden module leaves it out (CARD-0). */
export interface DashboardCards {
  waiting: { daily: number; monthly: number } | null;
  openExceptions: { pending: number; partial: number } | null;
  licences: { due: number; expired: number } | null;
  /** Audit observations past their (revised) target date (D-123, D-142). */
  auditOverdue: number | null;
  notInitiated: number | null;
  /** The day “not initiated” is counted for (today, or the chosen date). */
  notInitiatedDate: string;
}

export interface DashboardPendingRow extends ApprovalQueueItem {
  can: { approve: boolean; return: boolean };
}

export interface DashboardExceptionRow {
  id: string;
  plant: PlantRef;
  reportDate: string;
  problemHighlight: string | null;
  status: 'PENDING' | 'PARTIAL';
  /** Lines answered so far (a Partial row's highlight says which are left). */
  answered: number;
  /** Active questions in the checklist. */
  lineTotal: number;
}

/** A licence Due or Expired today (D-142): most overdue first. */
export interface DashboardLicenceRow {
  id: string;
  plant: PlantRef;
  licenceType: LicenceType;
  title: string;
  endDate: string;
  status: 'DUE' | 'EXPIRED';
  /** Expired: whole days since the end date. Due: whole days left until it (0 = ends today). */
  days: number;
}

/** An audit observation past its (revised) target date (D-142): oldest first. */
export interface DashboardAuditRow {
  id: string;
  auditId: string;
  observationCode: string;
  plant: PlantRef;
  auditType: AuditType;
  /** The date that counts: revised target date when entered, else the target date. */
  targetDate: string;
  overdueDays: number;
  observation: string | null;
}

/** Open work of one plant for the “Open items by plant” bar chart (D-142). */
export interface DashboardPlantLoad {
  plant: PlantRef;
  /** Null when that module's card is left out for this login (CARD-0). */
  waiting: number | null;
  exceptions: number | null;
  licences: number | null;
  audit: number | null;
}

export interface DashboardView {
  cards: DashboardCards;
  pending: DashboardPendingRow[] | null;
  openExceptions: DashboardExceptionRow[] | null;
  licences: DashboardLicenceRow[] | null;
  auditOverdue: DashboardAuditRow[] | null;
  /** Plants with at least one open item, most first. */
  byPlant: DashboardPlantLoad[];
}

export interface PerformancePoint {
  label: string;
  from: string;
  to: string;
  /** Approved bottling despatches (MT). Null when that bucket has no approved Daily MIS. */
  achieved: string | null;
  /** Projected bottling for the FY spread evenly per day (MT). */
  target: string;
  /** True when a saved Daily MIS in the bucket is not approved yet. */
  pending: boolean;
}

export interface PlantPerformance {
  range: '7D' | '30D' | '90D' | '1Y';
  points: PerformancePoint[];
  totals: { achieved: string; target: string };
}

/** Daily highlight of one plant (MR-4). Numbers are fixed-decimal strings. */
export interface DailyHighlight {
  stockGainLoss: string | null;
  eldPct: string | null;
  oldPct: string | null;
  breakdownMinutes: number | null;
  marketReturns: number | null;
  accuracyZero: string | null;
  /**
   * Share of cylinders filled within ±50 g (%): nil variation + the ±50 g band. The tender norm
   * is at least 95. Null when the accuracy bands were not filled in.
   */
  accuracyWithin50: string | null;
}

/** Where a plant stands for the period, worst signal first. */
export type PlantHealthLevel = 'ATTENTION' | 'NO_REPORT' | 'WATCH' | 'ON_TRACK';

/** The part of plant operations a health signal belongs to. */
export type HealthArea =
  | 'REPORTING'
  | 'EXCEPTION'
  | 'QUALITY'
  | 'STOCK'
  | 'RELIABILITY'
  | 'THROUGHPUT';

export interface HealthReason {
  area: HealthArea;
  level: Exclude<PlantHealthLevel, 'ON_TRACK'>;
  text: string;
}

export interface PlantHealth {
  level: PlantHealthLevel;
  /** Every signal behind the level, worst first. */
  reasons: HealthReason[];
}

export type PaceStatus =
  | 'BEHIND_MINIMUM'
  | 'BELOW_PROJECTED'
  | 'ON_TRACK'
  | 'NO_TARGET'
  /** Too few days filed this year to judge the pace or the change on last year. */
  | 'INCOMPLETE';

/** Financial-year-to-date bottling against the contract targets and last year. */
export interface BottlingPace {
  fy: string;
  /** Last day counted (the period end, never after today). */
  asOf: string;
  /** Share of the financial year gone by `asOf` (0–100). */
  elapsedPct: number;
  /** Cylinder despatches (MT) in filed Daily MIS from 1 April to `asOf`. */
  bottledMt: string;
  /** Days with a filed Daily MIS, out of the days since the plant started or the year began. */
  filedDays: number;
  expectedDays: number;
  /** Minimum / projected bottling for the year, scaled to the days gone by. */
  minimumToDateMt: string | null;
  projectedToDateMt: string | null;
  /** Same dates last financial year. */
  lastYearMt: string | null;
  /** Change on last year, in per cent. */
  yoyPct: string | null;
  status: PaceStatus;
}

export interface MonthlyHighlight {
  production: string | null;
  electricity: string | null;
  diesel: string | null;
  costPerMt: string | null;
  tenderCostPerMt: string | null;
  status: ReportStatus | null;
}

export interface ReviewPackRow {
  plant: PlantRef;
  /** Status of the Daily MIS (day pack) or Monthly MIS (month pack); null = not filed. */
  status: ReportStatus | null;
  daily: DailyHighlight | null;
  exception: { text: string; status: ExceptionRowStatus; id: string | null };
  lapse: { day: number; month: number; year: number };
  monthly: MonthlyHighlight | null;
  /** Current financial year projected bottling (MT). */
  projectedBottling: string | null;
  /** Current financial year minimum bottling (MT). */
  minimumBottling: string | null;
  capacity: string | null;
  production: string | null;
  /** Equipment quantities above zero, for the Operation Summary column. */
  equipment: string | null;
  /** Financial-year-to-date bottling against the plant's targets. */
  pace: BottlingPace;
  health: PlantHealth;
}

export interface ReviewFile {
  id: string;
  fileName: string;
  /** Where the record's file is downloaded (its own authorised endpoint). */
  url: string;
  plant: PlantRef;
  what: string;
}

export interface ReviewPackTotals {
  plants: number;
  filed: number;
  stockGainLoss: string | null;
  eldPctAverage: string | null;
  oldPctAverage: string | null;
  breakdownMinutes: string | null;
  marketReturns: string | null;
  accuracyZeroAverage: string | null;
  lapseDay: string | null;
  lapseMonth: string | null;
  lapseYear: string | null;
}

export interface ReviewPack extends Page<ReviewPackRow> {
  kind: 'DAY' | 'MONTH';
  /** `yyyy-MM-dd` (day pack) or `yyyy-MM` (month pack). */
  period: string;
  cards: {
    filed: number;
    total: number;
    notFiled: number;
    openExceptions: number;
    licencesDue: number;
    licencesExpired: number;
  };
  rows: ReviewPackRow[];
  /** Aggregates for all rows matching the current server-side search and filters (not just this page). */
  totals: ReviewPackTotals;
  /** All-plants Cumulative Daily Summary from the 1st of the month up to the period (MR-7). */
  summary: { from: string; to: string; approvedDays: number; items: CumulativeDailySummary };
  files: ReviewFile[];
}

/** KPI strip + summary for Management Review — grid loads separately. */
export interface ReviewPackHeader {
  kind: ReviewPack['kind'];
  period: string;
  cards: ReviewPack['cards'];
  summary: ReviewPack['summary'];
}

/** Plant grid page + files for Management Review. */
export interface ReviewPackGrid extends Page<ReviewPackRow> {
  kind: ReviewPack['kind'];
  period: string;
  rows: ReviewPackRow[];
  totals: ReviewPackTotals;
  files: ReviewFile[];
}

export interface Comparison {
  mode: 'PLANTS' | 'DATES';
  title: string;
  columns: { key: string; label: string }[];
  rows: { measure: string; values: (string | null)[] }[];
}

export type GraphKind = 'bar' | 'stacked' | 'line' | 'grouped' | 'stacked100';

export interface GraphChart {
  id: number;
  title: string;
  source: string;
  kind: GraphKind;
  unit: string;
  /**
   * `unit` set on a series = it is drawn in its own small panel with its own scale (never a
   * second y-axis on one chart, D-128); series without one share the chart's unit.
   */
  series: { key: string; label: string; unit?: string }[];
  /**
   * One point per day or month. Values are numbers as strings.
   * Null means no row. `pending` means a row exists and is not approved.
   */
  points: { label: string; values: Record<string, string | null>; pending?: boolean }[];
  /** The same numbers as a small table under the chart (GR-0). */
  table: { columns: string[]; rows: (string | null)[][] };
  note: string | null;
}

export interface GraphsView {
  plant: PlantRef;
  month: string;
  /** The six months shown by trend charts, oldest first. */
  months: string[];
  charts: GraphChart[];
  manHour: { enabled: boolean; hoursPerShift: number | null };
}

/** Plant/month chrome for Graphs — charts load on a separate route. */
export interface GraphsMeta {
  plant: PlantRef;
  month: string;
  months: string[];
  manHour: { enabled: boolean; hoursPerShift: number | null };
}

// ───────────────────────────────────────────── Operation Summary overview

/** One report day: plants that filed Daily MIS out of the plants running that day. */
export interface OverviewFilingDay {
  date: string;
  filed: number;
  expected: number;
}

export interface OverviewMissedPlant {
  plant: PlantRef;
  /** Days in the period with no Daily MIS filed. */
  days: number;
}

export interface OverviewMonthAccuracy {
  month: string;
  /** Average share of cylinders within ±50 g, 1 decimal; null with no usable report. */
  pct: string | null;
}

export interface OverviewStockPlant {
  plant: PlantRef;
  /** Month-to-date stock gain (+) or loss (−), MT. */
  mt: string;
}

export interface OverviewMonthExceptions {
  month: string;
  /** Daily Exception reports with a Yes line (an issue raised). */
  raised: number;
  /** Daily Exception reports filed with every line No. */
  allClear: number;
}

export interface OverviewOpenException {
  id: string;
  plant: PlantRef;
  reportDate: string;
  /** First line answered Yes; null when the plant was not operational. */
  line: number | null;
  daysOpen: number;
}

export interface OperationOverview {
  from: string;
  to: string;
  /** Plants in scope that were running at the end of the period. */
  plantCount: number;
  filing: {
    days: OverviewFilingDay[];
    /** Plants with the most days not filed, worst first. */
    missed: OverviewMissedPlant[];
  };
  accuracy: { months: OverviewMonthAccuracy[] };
  stock: { month: string; plants: OverviewStockPlant[] };
  exceptions: {
    months: OverviewMonthExceptions[];
    /** Oldest first, capped; `openTotal` counts them all. */
    open: OverviewOpenException[];
    openTotal: number;
  };
}
/** One plant's approved monthly figures for the plant-trend charts (null = no approved figure). */
export interface PlantTrendMonth {
  month: string;
  dieselDg: number | null;
  dieselFireEngine: number | null;
  ebUnits: number | null;
  dgUnits: number | null;
  /** Spare-part use, % of the month. */
  caps: number | null;
  seals: number | null;
  oRings: number | null;
  valves: number | null;
  /** Filling accuracy bands, % of cylinders filled (weighted by cylinders filled per day). */
  zero: number | null;
  p50: number | null;
  p100: number | null;
  beyond: number | null;
  /** Cylinders filled on the approved days of the month; the weight for combining plants. */
  fills: number;
}

export interface PlantTrend {
  plant: PlantRef;
  months: PlantTrendMonth[];
}

/** Monthly diesel, power, spares and filling figures for one, several or all plants. */
export interface PlantTrends {
  /** Month the window ends on. */
  month: string;
  /** Oldest first. */
  months: string[];
  plants: PlantTrend[];
}
export interface SearchHit {
  kind: 'PLANT' | 'DAILY_MIS' | 'MONTHLY_MIS' | 'EXCEPTION' | 'LICENCE' | 'AUDIT';
  id: string;
  title: string;
  subtitle: string;
  href: string;
}

export interface ImportStatus {
  apiConfigured: boolean;
  /** Last applied (not dry-run) load — “Last KEKA load: … IST · CSV”. */
  last: {
    at: string;
    source: ImportSource;
    fileName: string | null;
    totals: ImportTotals;
  } | null;
}
