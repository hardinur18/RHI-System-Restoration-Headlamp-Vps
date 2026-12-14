import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const {
  extractMapCoordinates,
  isValidMapCoordinate,
  selectVerifiedMapCoordinate,
  toGoogleMapsCoordinateUrl,
} = await import('../src/utils/mapCoordinates.ts');

const assertCoordinate = (actual, expected, label) => {
  assert.ok(actual, `${label}: coordinate was not extracted`);
  assert.equal(actual.lat, expected.lat, `${label}: latitude mismatch`);
  assert.equal(actual.lng, expected.lng, `${label}: longitude mismatch`);
};

assertCoordinate(
  extractMapCoordinates('https://maps.google.com/?q=-6.252996,107.118004'),
  { lat: -6.252996, lng: 107.118004 },
  'q parameter',
);

assertCoordinate(
  extractMapCoordinates('https://www.google.com/maps/search/?api=1&query=-6.3295131%2C106.9257115'),
  { lat: -6.3295131, lng: 106.9257115 },
  'encoded query parameter',
);

assertCoordinate(
  extractMapCoordinates('https://www.google.com/maps/place/Customer/@-6.1416512,106.8284305,12z/data=!4m6!3d-6.3295131!4d106.9257115'),
  { lat: -6.3295131, lng: 106.9257115 },
  'place pin wins over viewport',
);

assertCoordinate(
  extractMapCoordinates('<html>center=-5.7775775,106.6779755 data=!4m6!3d-6.3516559!4d107.1527947</html>'),
  { lat: -6.3516559, lng: 107.1527947 },
  'place pin wins over HTML map center',
);

assert.equal(
  extractMapCoordinates('https://maps.google.com/data=!2d106.9257115!3d-6.3295131'),
  null,
  'legacy protobuf viewport must not be treated as an exact place pin',
);

assertCoordinate(
  extractMapCoordinates('-6.3516559,107.1527947'),
  { lat: -6.3516559, lng: 107.1527947 },
  'raw coordinate pair',
);

assert.equal(extractMapCoordinates('https://maps.app.goo.gl/short-link'), null, 'short link must be expanded server-side');
assert.equal(extractMapCoordinates('https://maps.google.com/@-5.7775775,106.6779755,11z'), null, 'viewport must not become a customer pin');
assert.equal(extractMapCoordinates('https://maps.google.com/?center=-5.7775775,106.6779755'), null, 'map center must not become a customer pin');
assert.equal(isValidMapCoordinate(0, 0), false, 'zero coordinate must not be accepted');
assert.equal(
  toGoogleMapsCoordinateUrl('viewport=@-6.1,106.8 data=!3d-6.3!4d106.9'),
  'https://www.google.com/maps/search/?api=1&query=-6.3,106.9',
  'canonical coordinate URL must use the destination pin',
);

assertCoordinate(
  selectVerifiedMapCoordinate({
    mapsUrl: 'https://maps.app.goo.gl/customer-pin',
    storedLat: -6.1416512,
    storedLng: 106.8284305,
    resolvedUrl: 'https://maps.app.goo.gl/customer-pin',
    resolvedCoordinate: { lat: -6.3295131, lng: 106.9257115 },
    resolvedConfidence: 'exact',
  }),
  { lat: -6.3295131, lng: 106.9257115 },
  'resolved short-link pin wins over stale stored coordinate',
);
assert.equal(
  selectVerifiedMapCoordinate({
    mapsUrl: 'https://maps.app.goo.gl/customer-pin',
    storedLat: -5.7775775,
    storedLng: 106.6779755,
    resolvedUrl: 'https://maps.app.goo.gl/customer-pin',
    resolvedCoordinate: { lat: -5.7775775, lng: 106.6779755 },
    resolvedConfidence: 'unverified',
  }),
  null,
  'an unverified viewport response must never be rendered',
);
assert.equal(
  selectVerifiedMapCoordinate({
    mapsUrl: 'https://maps.app.goo.gl/customer-pin',
    storedLat: -6.1416512,
    storedLng: 106.8284305,
  }),
  null,
  'an unresolved link must not fall back to a stale stored coordinate',
);
assertCoordinate(
  selectVerifiedMapCoordinate({
    mapsUrl: 'https://maps.app.goo.gl/audited-customer-pin',
    storedLat: -6.2155532,
    storedLng: 107.0254664,
    storedConfidence: 'exact',
    storedSource: 'verified_backfill',
    storedVerifiedUrl: 'https://maps.app.goo.gl/audited-customer-pin',
  }),
  { lat: -6.2155532, lng: 107.0254664 },
  'a persisted exact coordinate remains usable when its verified URL is unchanged',
);
assert.equal(
  selectVerifiedMapCoordinate({
    mapsUrl: 'https://maps.app.goo.gl/replaced-customer-pin',
    storedLat: -6.2155532,
    storedLng: 107.0254664,
    storedConfidence: 'exact',
    storedSource: 'verified_backfill',
    storedVerifiedUrl: 'https://maps.app.goo.gl/old-customer-pin',
  }),
  null,
  'a saved coordinate must be invalidated when its Maps URL changes',
);

const orderFormSource = await readFile(new URL('../src/app/pages/orders/OrderForm.tsx', import.meta.url), 'utf8');
assert.match(orderFormSource, /sanitizedData\.lat = coords\.lat;/, 'order submit must persist latitude');
assert.match(orderFormSource, /sanitizedData\.lng = coords\.lng;/, 'order submit must persist longitude');
assert.match(orderFormSource, /lat: undefined,[\s\S]*lng: undefined,/, 'changing the Maps URL must invalidate old coordinates');

const monitoringSource = await readFile(new URL('../src/app/pages/Pemantauan.tsx', import.meta.url), 'utf8');
assert.doesNotMatch(monitoringSource, /updateOrderPatch\(/, 'monitoring must remain read-only');
assert.doesNotMatch(monitoringSource, /Math\.cos\(angle\)/, 'monitoring must not fabricate a customer point near a branch');
assert.match(monitoringSource, /useVerifiedOrderMapCoordinates/, 'monitoring must reject stale stored coordinates when a Maps URL exists');

const ordersPageSource = await readFile(new URL('../src/app/pages/Pesanan.tsx', import.meta.url), 'utf8');
assert.doesNotMatch(ordersPageSource, /Math\.cos\(angle\)/, 'the order map must not fabricate a point near Jakarta');
assert.match(ordersPageSource, /useVerifiedOrderMapCoordinates/, 'the order map must use verified Maps-link coordinates');

const masterDataSource = await readFile(new URL('../src/app/pages/master-data/context/MasterDataCtx.tsx', import.meta.url), 'utf8');
assert.match(masterDataSource, /normalizeOrderLocationForSave/, 'the order persistence boundary must normalize location data');
assert.match(masterDataSource, /lat: normalizedOrder\.lat,[\s\S]*lng: normalizedOrder\.lng,/, 'Maps URL patches must persist matching coordinates');
assert.match(masterDataSource, /mapsCoordinateVerifiedUrl: normalizedOrder\.mapsCoordinateVerifiedUrl/, 'Maps URL patches must persist verification provenance');
assert.match(masterDataSource, /previous && !previous\.mapsUrl\?\.trim\(\)/, 'legacy orders without a Maps URL must remain operationally editable');

const edgeServerSource = await readFile(new URL('../supabase/functions/server/index.tsx', import.meta.url), 'utf8');
assert.doesNotMatch(
  edgeServerSource,
  /from\s+["'][^"']*src\/utils\/mapCoordinates/,
  'the Edge resolver must stay self-contained for the pinned production bundle',
);
assert.match(edgeServerSource, /!3d\$\{coordinate\}!4d\$\{coordinate\}/, 'the Edge resolver must recognize exact place pins');
assert.doesNotMatch(edgeServerSource, /new RegExp\(`@\$\{coordinate\}/, 'the Edge resolver must reject viewport coordinates');
assert.doesNotMatch(edgeServerSource, /new RegExp\(`!2d\$\{coordinate\}!3d/, 'the Edge resolver must reject protobuf viewport coordinates');
assert.doesNotMatch(edgeServerSource, /\(\?:ll\|saddr\|center\)/, 'the Edge resolver must reject map center coordinates');
assert.match(edgeServerSource, /places\.googleapis\.com\/v1\/places:searchText/, 'text-only place links must use the exact place provider');
assert.match(edgeServerSource, /confidence: "unverified"/, 'unresolved links must be returned as unverified');

const backfillSource = await readFile(
  new URL('../supabase/migrations/202612141000_backfill_verified_order_map_coordinates.sql', import.meta.url),
  'utf8',
);
const correctedOrderIds = backfillSource.match(/'OP-[A-Z0-9]+'/g) || [];
assert.equal(correctedOrderIds.length, 17, 'all 17 known sea-coordinate orders must be included in the guarded backfill');
const correctedCoordinateRows = [...backfillSource.matchAll(
  /\('(?<id>OP-[A-Z0-9]+)',\s*'(?<url>https:\/\/maps\.app\.goo\.gl\/[^']+)',\s*(?<lat>-?\d+(?:\.\d+)?)(?:::[^,]+)?,\s*(?<lng>-?\d+(?:\.\d+)?)(?:::[^)]+)?\)/g,
)];
assert.equal(correctedCoordinateRows.length, 17, 'all backfill rows must contain a Maps URL and exact coordinate');
for (const row of correctedCoordinateRows) {
  const lat = Number(row.groups.lat);
  const lng = Number(row.groups.lng);
  assert.equal(isValidMapCoordinate(lat, lng), true, `${row.groups.id}: replacement coordinate must be valid`);
  assert.ok(
    Math.abs(lat - (-5.7775775)) > 0.1 || Math.abs(lng - 106.6779755) > 0.1,
    `${row.groups.id}: replacement coordinate must not remain on the audited sea viewport`,
  );
}
const currentDayCorrections = new Map(
  correctedCoordinateRows.map((row) => [row.groups.id, {
    lat: Number(row.groups.lat),
    lng: Number(row.groups.lng),
  }]),
);
assert.deepEqual(currentDayCorrections.get('OP-062E5'), { lat: -6.1105539, lng: 106.911073 });
assert.deepEqual(currentDayCorrections.get('OP-JY5NI'), { lat: -6.3351518, lng: 107.0158944 });
assert.deepEqual(currentDayCorrections.get('OP-R3FMG'), { lat: -6.3825903, lng: 106.9156542 });
assert.deepEqual(currentDayCorrections.get('OP-RJT6E'), { lat: -6.4017355, lng: 106.7091893 });
assert.deepEqual(currentDayCorrections.get('OP-U1S8I'), { lat: -6.2155532, lng: 107.0254664 });
assert.match(backfillSource, /orders\.maps_url = verified\.maps_url/, 'backfill must preserve admin corrections by guarding the original Maps URL');
assert.match(backfillSource, /orders\.lat between -5\.778 and -5\.777/, 'backfill must only replace the audited sea viewport coordinate');
assert.match(backfillSource, /maps_coordinate_source = 'verified_backfill'/, 'backfilled coordinates must be marked as independently verified');
assert.match(backfillSource, /add column if not exists maps_coordinate_confidence/, 'coordinate provenance schema must be installed safely');

console.log('Order Maps location tests passed.');
