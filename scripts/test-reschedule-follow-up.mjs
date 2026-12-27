import assert from 'node:assert/strict';
import { followUpState, inputWib, parseWib, prioritize, summarize } from '../src/app/pages/orders/rescheduleFollowUp.ts';

const now = Date.parse('2026-12-28T00:15:00+07:00');
const ago = hours => new Date(now - 3600000 * hours).toISOString();
const row = { id: 'a', price: 350000, source: 'transition', started_at: ago(240) };
for (const [age, level] of [[0, 'fresh'], [23.99, 'fresh'], [24, 'due'], [71.99, 'due'],
  [72, 'urgent'], [167.99, 'urgent'], [168, 'critical']]) {
  assert.equal(followUpState({ ...row, started_at: ago(age) }, now).level, level);
}
for (const [age, level] of [[-1, 'planned'], [0, 'due'], [72, 'urgent'], [168, 'critical']]) {
  assert.equal(followUpState({ ...row, next_at: ago(age) }, now).level, level);
}
assert.equal(inputWib(now), '2026-12-28T00:15');
assert.equal(parseWib(inputWib(now)), now);
const old = { ...row, started_at: null, source: 'appointment', service_date: '2026-12-21', service_time: '00:15:00' };
assert.equal(followUpState(old, now).level, 'critical');
assert.match(followUpState(old, now).detail, /Est. 7 hari/);
assert.equal(followUpState({ ...old, service_date: null }, now).level, 'due');
assert.equal(followUpState({ ...old, service_date: '2027-01-03' }, now).level, 'due');
assert.equal(followUpState(old, now).shortTime, 'Est. 7 hari');
assert.equal(followUpState(row, now).shortTime, '10 hari');
assert.equal(followUpState({ ...old, next_at: ago(-24) }, now).shortTime, '29 Des 00.15');
const sorted = prioritize([row, { ...row, id:'b', next_at: ago(-24) }, { ...row, id:'c', started_at: ago(24) },
  { ...row, id:'d', started_at: ago(80) }, { ...row, id:'e', started_at: ago(1) }], now);
assert.deepEqual(sorted.map(r => r.id), ['a','d','c','e','b']);
assert.deepEqual(summarize(sorted), { due: 3, critical: 1, amount: 1050000 });
console.log('Follow-up: elapsed hours, promises, WIB, legacy dates, sorting and amounts passed.');
