// Exercise the same page and mutation helpers as the app with an in-memory transport.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transform } from 'esbuild';
const source = readFileSync('src/app/pages/master-data/context/MasterDataCtx.tsx', 'utf8');
function slice(start, end) {
  const i = source.indexOf('const ' + start + ' =');
  const j = source.indexOf(end, i + 1);
  assert(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const fixture = `
 export function helpers(fetchWithTimeout,fetchDirectAppDataPage){
 const startPerfTimer=()=>()=>{},getSessionApiHeaders=async()=>({}),APP_DATA_FETCH_TIMEOUT_MS=2000;
 const toBusinessDayUtcRange=()=>({fromIso:'start',toIso:'end'});
 const buildRhiApiUrl=path=>'http://fixture.invalid'+path;
 const CACHEABLE_RANGE_TABLES=new Set(),CACHEABLE_MASTER_TABLES=new Set();
 const mapFetchedRows=(rows,mapper)=>mapper?mapper(rows):rows;
 const shouldRetryEmptyAppDataPageDirectly=()=>false;
 ${slice('appDataUrl', 'const fetchDirectAppDataPage =')}
 ${slice('fetchAppDataPage', 'const fetchAppDataPageStrict =')}
 ${slice('writeAppDataRow', 'type FetchDataOptions')}
 ${slice('fetchTodayLeadsDirectly', 'const ensureOrdersForDateRange =')}
 ${slice('fetchData', 'const isAssignmentSchemaCacheError =')}
 return {fetchAppDataPage,writeAppDataRow,fetchTodayLeadsDirectly,fetchData};
 }`;
const { code } = await transform(fixture, {
  loader: 'tsx',
  format: 'esm',
  define: { 'import.meta.env.DEV': 'false' },
});
const { helpers } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
for (const status of [401, 403, 503, 0]) {
  let calls = 0;
  const api = helpers(
    async () => {
      calls++;
      if (!status) throw Error('offline');
      return Response.json({ error: 'declined' }, { status });
    },
    () => assert.fail('unexpected second transport'),
  );
  for (const method of ['POST', 'PUT', 'DELETE'])
    await assert.rejects(
      api.writeAppDataRow(method, 'leads', 'id', {}),
      status === 401 || status === 403 ? /declined/ : /mengonfirmasi/,
    );
  assert.equal(calls, 3);
  if (status === 401 || status === 403)
    assert.equal((await api.fetchAppDataPage('leads', 0, 5)).forbidden, true);
}
const rows = Array.from({ length: 50103 }, (_, i) => ({ id: 'row-' + i }));
const page = (url) => {
  const params = new URL(url).searchParams;
  return Response.json({ rows: rows.slice(+params.get('from'), +params.get('to') + 1) });
};
const api = helpers(page, (_, from, to) => Promise.resolve(rows.slice(0, 603).slice(from, to + 1)));
assert.equal((await api.fetchTodayLeadsDirectly('today')).length, 603);
let published = [];
await api.fetchData('orders', (data) => published.push(data.length), undefined, { progressive: true });
assert.deepEqual(published, [50103]);
const controller = new AbortController();
const interrupted = helpers((url) => {
  controller.abort();
  return page(url);
});
await interrupted.fetchData('leads', () => assert.fail('stale data'), undefined, {
  signal: controller.signal,
});
console.log(
  'PASS 603 leads, 50,103 orders, single publish, navigation cancellation, access denial and no write replay',
);
