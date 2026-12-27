import assert from 'node:assert/strict';
import { checkedRoute } from '../src/app/components/ui/roadRoute.ts';

const summary = { has_toll: false, length: 4.2, time: 600 };
const leg = { summary, shape: '??AA', maneuvers: [{ street_names: ['Jalan Raya'] }] };
const trip = { status: 0, units: 'kilometers', summary, legs: [leg, leg, leg] };
const route = checkedRoute(trip, 4);
assert.equal(route.distance, 12600);
assert.equal(route.duration, 1800);
assert.equal(route.legs.length, 3);
assert.deepEqual(route.legs[0].steps[0].geometry.coordinates, [[0, 0], [0.000001, 0.000001]]);
assert.equal(checkedRoute(trip, 3), undefined);
assert.equal(checkedRoute({ ...trip, summary: { ...summary, has_toll: true } }, 4), undefined);
for (const invalid of [
    { summary: { ...summary, has_toll: true } },
    { summary: { length: 4, time: 600 } },
    { maneuvers: [{ toll: true }] },
    { maneuvers: [{ street_names: ['Jalan Tol Jakarta'] }] },
    { maneuvers: [] },
]) {
    assert.equal(checkedRoute({ ...trip, legs: [leg, { ...leg, ...invalid }, leg] }, 4), undefined);
}
console.log('Monitoring route checks passed');
