const SCHEDULE_UI_STATE_VERSION = 1;
const SCHEDULE_UI_STATE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SCHEDULE_BOOKING_CONTEXT_TTL_MS = 12 * 60 * 60 * 1000;
const SCHEDULE_SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const SCHEDULE_SNAPSHOT_MAX_BYTES = 1_800_000;

export type PersistedScheduleView = 'day' | 'week' | 'month' | 'list' | 'availability';
export type PersistedScheduleListDateMode = 'all' | 'daily';
export type PersistedAvailabilityPreset = 'today' | 'tomorrow' | 'next7' | 'next14' | null;

export type PersistedScheduleUiState = {
  view: PersistedScheduleView;
  listDateMode: PersistedScheduleListDateMode;
  currentDate: string;
  availabilityPreset: PersistedAvailabilityPreset;
  availabilityFrom?: string;
  availabilityTo?: string;
  selectedBranchId: string;
  selectedCSId: string;
  selectedTechId: string;
  selectedAdvertiserId: string;
  showLateOperatingSlot: boolean;
};

export type PersistedScheduleBookingContext = {
  source: 'schedule';
  scheduleDate?: string;
  scheduleTime?: string;
  technicianId?: string;
  technicianName?: string;
  branchId?: string;
  branchName?: string;
};

type StorageEnvelope<T> = {
  version: number;
  savedAt: number;
  value: T;
};

const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SCHEDULE_VIEWS = new Set<PersistedScheduleView>(['day', 'week', 'month', 'list', 'availability']);
const LIST_DATE_MODES = new Set<PersistedScheduleListDateMode>(['all', 'daily']);
const AVAILABILITY_PRESETS = new Set<Exclude<PersistedAvailabilityPreset, null>>(['today', 'tomorrow', 'next7', 'next14']);

const normalizeUserId = (userId?: string) => userId?.trim() || '';
const uiStateKey = (userId: string) => `rhi:schedule-ui:v${SCHEDULE_UI_STATE_VERSION}:${userId}`;
const bookingContextKey = (userId: string) => `rhi:schedule-booking-context:v${SCHEDULE_UI_STATE_VERSION}:${userId}`;
const scheduleSnapshotKey = (userId: string) => `rhi:schedule-snapshot:v${SCHEDULE_UI_STATE_VERSION}:${userId}`;

export const getScheduleBookingDraftStorageKey = (userId?: string) => {
  const normalizedUserId = normalizeUserId(userId);
  return normalizedUserId
    ? `rhi:schedule-booking-draft:v${SCHEDULE_UI_STATE_VERSION}:${normalizedUserId}`
    : undefined;
};

const readEnvelope = <T>(key: string, ttlMs: number): T | null => {
  if (typeof window === 'undefined') return null;

  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) || 'null') as StorageEnvelope<T> | null;
    if (!parsed || parsed.version !== SCHEDULE_UI_STATE_VERSION || !Number.isFinite(parsed.savedAt)) {
      return null;
    }
    if (Date.now() - parsed.savedAt > ttlMs) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed.value;
  } catch {
    return null;
  }
};

const writeEnvelope = <T>(key: string, value: T) => {
  if (typeof window === 'undefined') return;

  try {
    const envelope: StorageEnvelope<T> = {
      version: SCHEDULE_UI_STATE_VERSION,
      savedAt: Date.now(),
      value,
    };
    window.localStorage.setItem(key, JSON.stringify(envelope));
  } catch {
    // Persistence is best-effort; a full storage area must not break scheduling.
  }
};

const isDateKey = (value: unknown): value is string =>
  typeof value === 'string' && DATE_KEY_PATTERN.test(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const readScheduleUiState = (userId?: string): PersistedScheduleUiState | null => {
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId) return null;

  const value = readEnvelope<Partial<PersistedScheduleUiState>>(
    uiStateKey(normalizedUserId),
    SCHEDULE_UI_STATE_TTL_MS,
  );
  if (
    !value ||
    !SCHEDULE_VIEWS.has(value.view as PersistedScheduleView) ||
    !LIST_DATE_MODES.has(value.listDateMode as PersistedScheduleListDateMode) ||
    !isDateKey(value.currentDate) ||
    !isNonEmptyString(value.selectedBranchId) ||
    !isNonEmptyString(value.selectedCSId) ||
    !isNonEmptyString(value.selectedTechId) ||
    !isNonEmptyString(value.selectedAdvertiserId) ||
    typeof value.showLateOperatingSlot !== 'boolean'
  ) {
    return null;
  }

  const availabilityPreset = value.availabilityPreset === null
    ? null
    : AVAILABILITY_PRESETS.has(value.availabilityPreset as Exclude<PersistedAvailabilityPreset, null>)
      ? value.availabilityPreset as Exclude<PersistedAvailabilityPreset, null>
      : 'next7';

  return {
    view: value.view as PersistedScheduleView,
    listDateMode: value.listDateMode as PersistedScheduleListDateMode,
    currentDate: value.currentDate,
    availabilityPreset,
    availabilityFrom: isDateKey(value.availabilityFrom) ? value.availabilityFrom : undefined,
    availabilityTo: isDateKey(value.availabilityTo) ? value.availabilityTo : undefined,
    selectedBranchId: value.selectedBranchId,
    selectedCSId: value.selectedCSId,
    selectedTechId: value.selectedTechId,
    selectedAdvertiserId: value.selectedAdvertiserId,
    showLateOperatingSlot: value.showLateOperatingSlot,
  };
};

export const writeScheduleUiState = (userId: string | undefined, value: PersistedScheduleUiState) => {
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId) return;
  writeEnvelope(uiStateKey(normalizedUserId), value);
};

export const readScheduleBookingContext = (userId?: string): PersistedScheduleBookingContext | null => {
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId) return null;

  const value = readEnvelope<Partial<PersistedScheduleBookingContext>>(
    bookingContextKey(normalizedUserId),
    SCHEDULE_BOOKING_CONTEXT_TTL_MS,
  );
  if (!value || value.source !== 'schedule') return null;
  if (value.scheduleDate && !isDateKey(value.scheduleDate)) return null;

  return {
    source: 'schedule',
    scheduleDate: value.scheduleDate,
    scheduleTime: typeof value.scheduleTime === 'string' ? value.scheduleTime : undefined,
    technicianId: typeof value.technicianId === 'string' ? value.technicianId : undefined,
    technicianName: typeof value.technicianName === 'string' ? value.technicianName : undefined,
    branchId: typeof value.branchId === 'string' ? value.branchId : undefined,
    branchName: typeof value.branchName === 'string' ? value.branchName : undefined,
  };
};

export const writeScheduleBookingContext = (
  userId: string | undefined,
  value: PersistedScheduleBookingContext,
) => {
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId) return;
  writeEnvelope(bookingContextKey(normalizedUserId), value);
};

export const clearScheduleBookingPersistence = (userId?: string) => {
  if (typeof window === 'undefined') return;
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId) return;

  window.localStorage.removeItem(bookingContextKey(normalizedUserId));
  const draftKey = getScheduleBookingDraftStorageKey(normalizedUserId);
  if (draftKey) window.localStorage.removeItem(draftKey);
};

export type PersistedScheduleSnapshot<TItem, TTechnicianSchedule> = {
  monthKey: string;
  items: TItem[];
  technicianSchedules: TTechnicianSchedule[];
};

export const readScheduleSnapshot = <TItem, TTechnicianSchedule>(
  userId: string | undefined,
  monthKey: string,
): PersistedScheduleSnapshot<TItem, TTechnicianSchedule> | null => {
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId || !/^\d{4}-\d{2}$/.test(monthKey)) return null;

  const snapshot = readEnvelope<PersistedScheduleSnapshot<TItem, TTechnicianSchedule>>(
    scheduleSnapshotKey(normalizedUserId),
    SCHEDULE_SNAPSHOT_TTL_MS,
  );
  if (
    !snapshot ||
    snapshot.monthKey !== monthKey ||
    !Array.isArray(snapshot.items) ||
    !Array.isArray(snapshot.technicianSchedules)
  ) {
    return null;
  }

  return snapshot;
};

export const writeScheduleSnapshot = <TItem, TTechnicianSchedule>(
  userId: string | undefined,
  snapshot: PersistedScheduleSnapshot<TItem, TTechnicianSchedule>,
) => {
  if (typeof window === 'undefined') return;
  const normalizedUserId = normalizeUserId(userId);
  if (!normalizedUserId || !/^\d{4}-\d{2}$/.test(snapshot.monthKey)) return;

  try {
    const envelope: StorageEnvelope<PersistedScheduleSnapshot<TItem, TTechnicianSchedule>> = {
      version: SCHEDULE_UI_STATE_VERSION,
      savedAt: Date.now(),
      value: snapshot,
    };
    const serialized = JSON.stringify(envelope);
    if (serialized.length > SCHEDULE_SNAPSHOT_MAX_BYTES) return;
    window.localStorage.setItem(scheduleSnapshotKey(normalizedUserId), serialized);
  } catch {
    // Snapshot hydration is an optimization; live loading remains authoritative.
  }
};
