import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

class MemoryStorage {
  #entries = new Map();

  getItem(key) {
    return this.#entries.has(key) ? this.#entries.get(key) : null;
  }

  setItem(key, value) {
    this.#entries.set(key, String(value));
  }

  removeItem(key) {
    this.#entries.delete(key);
  }
}

globalThis.window = {
  localStorage: new MemoryStorage(),
  sessionStorage: new MemoryStorage(),
};

const {
  clearScheduleBookingPersistence,
  getScheduleBookingDraftStorageKey,
  readScheduleBookingContext,
  readScheduleSnapshot,
  readScheduleUiState,
  writeScheduleBookingContext,
  writeScheduleSnapshot,
  writeScheduleUiState,
} = await import('../src/app/services/schedulePersistence.ts');
const { replaceRowsInDateRange } = await import(
  '../src/app/pages/master-data/context/internal/masterDataRangeUtils.ts'
);

const userId = 'schedule-contract-user';
const uiState = {
  view: 'week',
  listDateMode: 'daily',
  currentDate: '2026-11-27',
  availabilityPreset: 'next7',
  availabilityFrom: '2026-11-27',
  availabilityTo: '2026-12-03',
  selectedBranchId: 'branch-a',
  selectedCSId: 'cs-a',
  selectedTechId: 'tech-a',
  selectedAdvertiserId: 'advertiser-a',
  showLateOperatingSlot: true,
};
writeScheduleUiState(userId, uiState);
assert.deepEqual(readScheduleUiState(userId), uiState, 'schedule UI state must survive a remount');

const bookingContext = {
  source: 'schedule',
  scheduleDate: '2026-11-27',
  scheduleTime: '10:00',
  technicianId: 'tech-a',
  branchId: 'branch-a',
};
writeScheduleBookingContext(userId, bookingContext);
assert.deepEqual(
  readScheduleBookingContext(userId),
  { ...bookingContext, technicianName: undefined, branchName: undefined },
  'timeline booking context must survive a remount',
);
const draftStorageKey = getScheduleBookingDraftStorageKey(userId);
assert.ok(draftStorageKey, 'booking draft key must be user-scoped');
window.localStorage.setItem(draftStorageKey, JSON.stringify({ savedAt: Date.now(), value: { id: 'draft' } }));
clearScheduleBookingPersistence(userId);
assert.equal(readScheduleBookingContext(userId), null, 'booking context must clear after cancel/save');
assert.equal(window.localStorage.getItem(draftStorageKey), null, 'booking draft must clear after cancel/save');

const snapshot = {
  monthKey: '2026-11',
  items: [{ id: 'order-a', serviceDate: '2026-11-27' }],
  technicianSchedules: [{ id: 'off-a', date: '2026-11-27' }],
};
writeScheduleSnapshot(userId, snapshot);
assert.deepEqual(
  readScheduleSnapshot(userId, '2026-11'),
  snapshot,
  'last successful schedule snapshot must remain available during resume',
);
assert.equal(
  readScheduleSnapshot(userId, '2026-12'),
  null,
  'a cached month must never leak into a different month',
);

const refreshedRows = replaceRowsInDateRange(
  [{ id: 'new-inside', date: '2026-11-27' }],
  [
    { id: 'old-inside', date: '2026-11-27' },
    { id: 'outside', date: '2026-12-01' },
  ],
  '2026-11-01',
  '2026-11-30',
  (row) => row.date,
);
assert.deepEqual(
  refreshedRows.map((row) => row.id),
  ['new-inside', 'outside'],
  'scoped refresh must replace only rows in the active month',
);

const bootstrapPlanSource = await readFile(
  new URL('../src/app/pages/master-data/context/internal/masterDataBootstrapPlan.ts', import.meta.url),
  'utf8',
);
assert.doesNotMatch(
  bootstrapPlanSource,
  /normalizedPath\.startsWith\('\/schedule'\)/,
  'schedule route must not load full booking/schedule history in the background',
);

const scheduleSource = await readFile(new URL('../src/app/pages/Schedule.tsx', import.meta.url), 'utf8');
assert.doesNotMatch(
  scheduleSource,
  /\btriggerRefresh\s*\(/,
  'PWA resume must not call the global master-data refresh',
);
assert.match(
  scheduleSource,
  /refreshScheduleForDateRange\(\{ from: monthStart, to: monthEnd \}\)/,
  'PWA resume must refresh only the visible month',
);
assert.match(scheduleSource, /visibilitychange/, 'schedule must listen for PWA resume');
assert.match(
  scheduleSource,
  /SCHEDULE_PWA_RESUME_REFRESH_COOLDOWN_MS/,
  'PWA resume must have a refresh cooldown',
);
assert.match(
  scheduleSource,
  /normalizeCustomerPhone\(booking\.customerPhone\)/,
  'timeline booking must normalize the customer phone before matching an existing lead',
);
assert.match(
  scheduleSource,
  /Booking terhubung ke prospek WhatsApp yang sudah ada/,
  'timeline booking must preserve the live existing-lead linkage behavior',
);
assert.match(
  scheduleSource,
  /Nomor ini sudah memiliki booking aktif/,
  'timeline booking must reject a duplicate active booking for the same lead',
);
assert.match(
  scheduleSource,
  /updateLead\(existingLead\)/,
  'a failed booking must restore the original linked lead',
);

const bookingFormSource = await readFile(
  new URL('../src/app/pages/leads/ProspectBookingForm.tsx', import.meta.url),
  'utf8',
);
assert.match(bookingFormSource, /draftStorageKey/, 'timeline booking form must persist its draft');
assert.match(
  bookingFormSource,
  /if \(result !== false\)/,
  'failed booking submissions must retain the draft',
);

console.log('Schedule resume and persistence contract tests passed.');
