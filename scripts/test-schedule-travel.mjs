import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { assessScheduleTravel, travelDecision } from '../src/app/services/scheduleTravel.ts';

// Execute the real save validators with an in-memory, read-only schedule.
const db = { orders: [], prospect_bookings: [], technician_schedules: [], leads: [] };
const warnings = [];
globalThis.testGateway = {
  from(table) {
    let rows = db[table];
    let keys;
    return {
      select(fields) {
        keys = fields.split(',').map(x => x.trim());
        return this;
      },
      eq(key, value) { rows = rows.filter(row => row[key] === value); return this; },
      in(key, values) { rows = rows.filter(row => values.includes(row[key])); return this; },
      limit(n) { rows = rows.slice(0, n); return this; },
      get data() { return rows.map(row => Object.fromEntries(keys.map(key => [key, row[key]]))); },
    };
  },
};
globalThis.testWarnings = warnings;
const bundle = await build({
  stdin: { contents: `
    export * from './src/app/services/orderScheduleValidation.ts';
    export * from './src/app/services/scheduleTravelReview.ts';
  `, resolveDir: process.cwd() },
  platform: 'node', format: 'esm', bundle: true, write: false,
  define: { 'import.meta.env': JSON.stringify({ VITE_RHI_UAT: 'true' }) },
  plugins: [{ name: 'fixtures', setup(b) {
    b.onResolve({ filter: /^(?:@\/lib\/rhiVpsClient|@\/utils\/mapUtils|sonner)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    b.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
      export const rhiVpsClient = globalThis.testGateway;
      export const toast = { warning: text => globalThis.testWarnings.push(text) };
      export const resolveCoordinatesFromMapsUrl = async () => null;
    ` }));
  } }],
});
const { validateOrderScheduleFromDB, validateProspectBookingScheduleFromDB, reviewTravelOnSave,
  shouldValidateOrderScheduleOnSave, shouldValidateProspectBookingScheduleOnSave } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));

const date = '2027-01-01';
const slot = { technicianId: 'T1', serviceDate: date, serviceTime: '10:00', mapsUrl: '-6.194,106.823' };
const booking = { id: 'new', technicianId: 'T1', scheduleDate: date, scheduleTime: '10:00', mapsUrl: slot.mapsUrl };
const first = { technician_id: 'T1', service_date: date, service_time: '08:00', id: 'A', maps_url: '-6.2,106.816' };
const last = { technician_id: 'T1', schedule_date: date, schedule_time: '12:00', id: 'C', maps_url: '-6.597,106.806' };
const other = { ...slot, serviceTime: '09:00' };
const never = () => assert.fail('Unexpected call');
assert.deepEqual(await assessScheduleTravel(slot, [{ ...other, technicianId: 'T2' },
  { ...other, serviceDate: '2027-01-02' }], never, never), []);
assert.equal(shouldValidateOrderScheduleOnSave(slot, { ...slot, notes: 'x' }), false);
assert.equal(shouldValidateOrderScheduleOnSave(slot, { ...slot, mapsUrl: first.maps_url }), true);
assert.equal(shouldValidateProspectBookingScheduleOnSave(booking, { ...booking, mapsUrl: first.maps_url }), true);
assert.equal(shouldValidateProspectBookingScheduleOnSave(booking, { ...booking, status: 'cancelled' }), false);
db.orders = [first, { ...first, technician_id: 'T2', service_time: '10:00' },
  { ...first, service_date: '2027-01-02', service_time: '10:00' },
  { ...first, id: 'B', service_time: '09:00', status: 'reschedule' },
  { ...first, id: 'D', service_time: '15:00' }];
db.prospect_bookings = [last, { ...last, id: 'cancel', status: 'cancelled', schedule_time: '11:00' },
  { ...last, id: 'linked', order_id: 'A', schedule_time: '11:00' },
  { ...last, id: 'closed', lead_id: 'L', schedule_time: '11:00' }];
db.leads = [{ id: 'L', status: 'Closing' }];
const requests = [];
let outbound = 2700;
const realFetch = globalThis.fetch;
const production = process.argv.includes('--production');
const useRouter = production || process.argv.includes('--local');
const origin = production ? 'https://rhi.polesheadlamp.id' : 'http://127.0.0.1:4173';
globalThis.fetch = async (url, options) => {
  assert.equal(url, '/__rhi/road/route');
  const body = JSON.parse(options.body);
  assert.equal(body.costing_options.auto.exclude_tolls, true);
  const pair = body.locations.map(p => p.lat);
  requests.push(pair);
  if (useRouter) return realFetch(origin + url, { ...options, headers: { ...options.headers, Origin: origin } });
  const summary = { has_toll: false, length: 10, time: pair[0] === -6.194 ? outbound : 1800 };
  return Response.json({ trip: { status: 0, units: 'kilometers', summary,
    legs: [{ summary, shape: '??AA', maneuvers: [{}] }] } });
};
const saveOrder = (role, changes = {}) => validateOrderScheduleFromDB({ ...slot, ...changes }, [], { reviewTravel: reviewTravelOnSave(role) });
const saveBooking = (role, changes = {}) => validateProspectBookingScheduleFromDB({ ...booking, ...changes }, [], { reviewTravel: reviewTravelOnSave(role) });
let confirmations = 0;
let accept = false;
globalThis.window = { confirm: () => { confirmations++; return accept; } };
for (const save of [saveOrder, saveBooking]) {
  requests.length = 0;
  warnings.length = 0;
  outbound = 2700;
  if (!useRouter) {
    assert.equal(await save('CS'), null);
    assert.deepEqual(requests, [[-6.2, -6.194], [-6.194, -6.597]]);
  }
  outbound = 2700.01;
  const error = await save('CS');
  assert.match(error, /10:00 → 12:00/);
  assert.doesNotMatch(error, /08:00 → 10:00/);
  assert.equal(warnings.length, 0);
  if (!useRouter) assert.match(error, /46 menit/);
  assert.equal(confirmations, 0);
  accept = false;
  assert.match(await save('Admin PIC'), /belum disimpan/);
  accept = true;
  assert.equal(await save('Admin PIC'), null);
  assert.equal(confirmations, 2);
  confirmations = 0;
  warnings.length = 0;
  assert.equal(await save('CS', { mapsUrl: '' }), null);
  assert.match(warnings[0], /belum terverifikasi/);
  db.orders[0] = { ...first, maps_url: '' };
  assert.match(await save('CS'), /melebihi batas/);
  db.orders[0] = first;
  db.orders.push({ ...first, id: 'same', service_time: '10:00' });
  assert.match(await save('Admin PIC'), /bentrok/);
  assert.equal(confirmations, 0);
  db.orders.pop();
}
db.orders = [first];
db.prospect_bookings = [{ ...last, lead_id: 'self' }];
assert.equal(await saveOrder('CS', { leadId: 'self' }), null);
assert.equal(await saveBooking('CS', { id: last.id }), null);
db.orders = [];
assert.equal(await saveOrder('CS', { leadId: 'self' }), null);
db.technician_schedules = [{ user_id: 'T1', date, type: 'Libur' }];
assert.match(await saveOrder('Admin PIC'), /Libur/);
assert.equal(confirmations, 0);
globalThis.fetch = async () => { throw new Error('offline'); };
db.technician_schedules = [];
warnings.length = 0;
assert.equal(await saveOrder('CS'), null);
assert.match(warnings[0], /belum terverifikasi/);
assert.equal(travelDecision([], false, never).error, null);
console.log('Schedule travel and save checks passed (' + (useRouter ? origin : 'controlled durations') + ')');
