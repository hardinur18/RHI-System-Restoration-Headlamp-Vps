// Isolated PostgreSQL. Only synthetic orders, users and bank accounts.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { commissionBalances } from '../src/app/pages/finance/internal-commission/commissionBalances.ts';
import { paymentError, sameCommissionDeltas } from '../supabase/functions/server/commission_payments.ts';

const { PGlite } = await import(process.env.RHI_PGLITE || '@electric-sql/pglite');
const db = new PGlite();
const sql = (file) => readFileSync('supabase/migrations/' + file + '.sql', 'utf8');
const actor = randomUUID();
const first = randomUUID();
const row = async (sql, values = []) => (await db.query(sql, values)).rows[0];
const testInput = {
  requestId: first,
  key: 'avit',
  user: 'a',
  amount: 40,
  expectedPaid: 0,
  date: '2025-12-28',
  account: 'test',
  note: '',
};
assert.equal(paymentError(testInput), '');
for (const invalid of [
  { amount: 0 },
  { amount: NaN },
  { amount: -1 },
  { amount: 0.004 },
  { proof: 'data:image/png;base64,INVALID' },
  { key: 'x' },
  { note: 'x'.repeat(501) },
])
  assert.ok(paymentError({ ...testInput, ...invalid }));
const delta = {
  sourcePeriodStart: '2025-11-28',
  locked: { avitCommission: 100 },
  delta: { avitCommission: 20 },
  canInclude: true,
};
assert.ok(sameCommissionDeltas([delta], [delta]));
assert.ok(!sameCommissionDeltas([delta], [{ ...delta, delta: { avitCommission: 40 } }]));
assert.ok(!sameCommissionDeltas([], [delta]));
const simple = [
  { recipient_key: 'avit', recipient_user_id: 'a', commission_amount: 50 },
  { recipient_key: 'avit', recipient_user_id: 'b', commission_amount: 25, item_kind: 'reconciliation' },
];
assert.deepEqual(
  commissionBalances(simple, [{ recipient_key: 'avit', recipient_user_id: 'a', amount: '15' }], false).map(
    (x) => x.remaining,
  ),
  [35, 25],
);
assert.deepEqual(
  commissionBalances(simple, [], true).map((x) => x.remaining),
  [0, 0],
);
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.payment_methods(id text primary key,status text,account_type text,bank_name text,account_number text);
    insert into payment_methods values ('test','active','bank','Demo','10000'),('qr','active','qris','QR','00000');
    create table public.operational_expense_ledger (
      expense_date date, period_key text, branch_id text, branch_name text, category text, subcategory text,
      vendor_name text, description text, amount numeric, currency text, payment_source text, payment_date date,
      source_type text, source_ref text, notes text, status text, approval_status text, approved_at timestamptz,
      approved_by text, approved_by_name text, created_by text, created_by_name text,updated_by text,updated_by_name text);
    create unique index payment_source_ref on operational_expense_ledger(source_ref)
      where source_type='internal_commission' and status='active' and source_ref<>'';
  `);
  await db.exec(sql('202612011100_create_internal_commission_ledger'));
  const expenses = sql('202612030900_operational_expense_accounting_foundation');
  const start = expenses.indexOf(
    'create or replace function public.fn_post_internal_commission_to_operational_expense()',
  );
  const end = expenses.indexOf(
    'execute function public.fn_post_internal_commission_to_operational_expense();',
    start,
  );
  assert.ok(start > 0 && end > start);
  await db.exec(expenses.slice(start, expenses.indexOf(';', end) + 1));
  await db.exec(sql('202612302200_internal_commission_payments'));
  const privileges =
    await row(`select has_table_privilege('authenticated','internal_commission_payments','select') as can_read,
    has_function_privilege('anon',oid,'execute') as can_write from pg_proc where proname='record_internal_commission_payment'`);
  assert.deepEqual(privileges, { can_read: false, can_write: false });
  const items = [
    ['avit', 'a', 100],
    ['nida', 'n', 50],
    ['adit', 'd', 25],
  ].map(([recipientKey, recipientUserId, commissionAmount]) => ({
    recipientKey,
    recipientUserId,
    recipientName: recipientKey,
    commissionAmount,
    sourcePeriodStart: '2025-11-28',
    sourcePeriodEnd: '2025-12-27',
    leadDate: '2025-12-01',
    orderId: 'test',
    itemKind: 'base',
    basisAmount: 5000,
    rate: 1,
  }));
  const { id } = await row(
    `select fn_internal_commission_save_draft('2025-11-28','2025-12-27',now(),'{}','{}',$1,175,0,'',$2,'Owner') as id`,
    [JSON.stringify(items), actor],
  );
  const run = () =>
    row('select status,updated_at::text as stamp from internal_commission_runs where id=$1', [id]);
  const expense = () =>
    row(
      'select count(*)::int as entries,sum(amount)::int as amount,max(payment_date)::text as paid from operational_expense_ledger',
    );
  const pay = (key, user, amount, expected, request = randomUUID(), date = '2025-12-28', bank = 'test') =>
    row(`select record_internal_commission_payment($1,$2,$3,$4,$5,$6,$7,$8,'',null,$9,'Owner') as result`, [
      id,
      request,
      key,
      user,
      amount,
      expected,
      date,
      bank,
      actor,
    ]);
  const change = async (action, stamp) =>
    row(`select transition_commission_snapshot($1,$2,$3,$4,'Owner')`, [id, stamp, action, actor]);
  await assert.rejects(pay('avit', 'a', 40, 0), /terkunci/);
  const draft = await run();
  await change('review', draft.stamp);
  await assert.rejects(change('lock', draft.stamp), /berubah/);
  await change('lock', (await run()).stamp);
  assert.deepEqual(await expense(), { entries: 1, amount: 175, paid: null });
  await assert.rejects(
    row("select fn_internal_commission_transition($1,'paid',$2,'Owner','')", [id, actor]),
    /belum lengkap/,
  );
  await assert.rejects(pay('avit', 'a', 40, 0, randomUUID(), '2099-01-01'), /tanggal/);
  await assert.rejects(pay('avit', 'a', 40, 0, randomUUID(), '2025-12-28', 'qr'), /Rekening/);
  await assert.rejects(pay('avit', 'other', 40, 0), /melebihi/);
  assert.equal((await pay('avit', 'a', 40, 0, first)).result, first);
  assert.equal((await pay('avit', 'a', 40, 0, first)).result, first);
  await assert.rejects(pay('avit', 'a', 39, 0, first), /Referensi/);
  await assert.rejects(pay('avit', 'a', 40, 0), /berubah/);
  await assert.rejects(pay('avit', 'a', 61, 40), /melebihi/);
  await pay('avit', 'a', 60, 40, randomUUID(), '2025-12-30');
  await pay('adit', 'd', 25, 0);
  assert.equal((await run()).status, 'locked');
  assert.deepEqual(await expense(), { entries: 1, amount: 175, paid: null });
  const last = randomUUID();
  await pay('nida', 'n', 50, 0, last);
  await pay('nida', 'n', 50, 0, last);
  assert.equal((await run()).status, 'paid');
  await assert.rejects(pay('nida', 'n', 50, 0), /terkunci/);
  assert.deepEqual(await expense(), { entries: 1, amount: 175, paid: '2025-12-30' });
  assert.equal(
    (await row("select count(*)::int as n from internal_commission_run_events where event_type='payment'")).n,
    4,
  );
  assert.equal(
    (await row('select sum(commission_amount)::int as n from internal_commission_settlements')).n,
    175,
  );

  // Two draft periods might both include the same historical difference.
  async function prepareAdjustment(from, to) {
    const metrics = {
      reconciliationGroups: [
        { decision: 'include', sourcePeriodStart: '2025-11-28', locked: { totalCommission: 175 } },
      ],
    };
    const item = { ...items[0], orderId: 'adjust-' + from, itemKind: 'reconciliation', commissionAmount: 10 };
    const draft = await row(
      `select fn_internal_commission_save_draft($1,$2,now(),'{}',$3,$4,0,10,'',$5,'Owner') as id`,
      [from, to, JSON.stringify(metrics), JSON.stringify([item]), actor],
    );
    await row("select fn_internal_commission_transition($1,'review',$2,'Owner','')", [draft.id, actor]);
    return () => row("select fn_internal_commission_transition($1,'lock',$2,'Owner','')", [draft.id, actor]);
  }
  const lockOne = await prepareAdjustment('2025-12-28', '2026-01-27');
  const lockTwo = await prepareAdjustment('2026-01-28', '2026-02-27');
  await lockOne();
  await assert.rejects(lockTwo(), /Selisih periode lama sudah berubah/);
  assert.deepEqual(await expense(), { entries: 2, amount: 185, paid: '2025-12-30' });
  assert.equal(
    (await row('select sum(commission_amount)::int as n from internal_commission_settlements')).n,
    185,
  );
  console.log(
    'PASS receipt, stale tabs, idempotency, partial/full, bank, proof, locked rights, privileges, single expense and actual date',
  );
} finally {
  await db.close();
}

// Exercise the server's actual reconciliation and HTTP handlers with in-memory data only.
async function verifyCarryForward() {
  const { transform } = await import('esbuild');
  const source = readFileSync('supabase/functions/server/internal_commissions.tsx', 'utf8');
  const { code } = await transform(source.replace(/^import .*$/gm, '').replace('export default app;', ''), {
    loader: 'tsx',
  });
  const handlers = new Map();
  class Router {
    options() {}
    put() {}
    post(k, fn) {
      handlers.set(k, fn);
    }
    get(k, fn) {
      handlers.set(k, fn);
    }
  }
  const { groups, calculate, agreement } = new Function(
    'Hono',
    'paymentError',
    'sameCommissionDeltas',
    'getRequesterAccessContext',
    code +
      ';return {groups:buildAggregateReconciliationGroups,calculate:calculateRun,agreement:normalizeAgreement}',
  )(Router, paymentError, sameCommissionDeltas, async () => ({ isOwner: false, role: 'PIC' }));
  const ctx = { req: { raw: { headers: {} } }, json: (_, status) => status };
  for (const path of ['/runs/:runId/payments', '/payments/:id/proof', '/history'])
    assert.equal(await handlers.get(path)(ctx), 403);
  const settings = agreement({ avitUserId: 'a', nidaUserId: 'n', aditAdvertiserId: 'd' });
  const start = '2025-11-28';
  const original = {
    id: 'old',
    period_start: start,
    period_end: '2025-12-27',
    status: 'locked',
    agreement_snapshot: settings,
  };
  const tables = {
    profiles: [],
    daily_ads: [],
    internal_commission_settlements: [],
    internal_commission_runs: [original],
    internal_commission_run_items: ['avit', 'nida'].map((recipient_key, i) => ({
      run_id: 'old',
      source_period_start: start,
      recipient_key,
      basis_amount: 10000,
      commission_amount: i ? 100 : 200,
    })),
    orders: [
      { lead_date: start, status: 'done', price: 10000 },
      { lead_date: start, status: 'done', price: 5000, finished_at: '2026-01-27T16:59:59Z' },
      { lead_date: start, status: 'done', price: 3000, finished_at: '2026-01-27T17:00:00Z' },
    ],
  };
  const api = {
    from(table) {
      let rows = tables[table];
      return {
        select() {
          return this;
        },
        order() {
          return this;
        },
        in(k, list) {
          rows = rows.filter((r) => list.includes(r[k]));
          return this;
        },
        eq(k, v) {
          rows = rows.filter((r) => r[k] === v);
          return this;
        },
        lt(k, v) {
          rows = rows.filter((r) => r[k] < v);
          return this;
        },
        lte(k, v) {
          rows = rows.filter((r) => r[k] <= v);
          return this;
        },
        gte(k, v) {
          rows = rows.filter((r) => r[k] >= v);
          return this;
        },
        range(a, b) {
          return { data: rows.slice(a, b + 1) };
        },
        then(resolve) {
          resolve({ data: rows });
        },
      };
    },
  };
  const next = '2025-12-28',
    end = '2026-01-27';
  const [pending] = await groups(api, next, end);
  assert.equal(pending.decision, 'pending');
  assert.equal(pending.delta.totalCommission, 150);
  assert.equal((await calculate(api, next, end, settings, [pending])).reconciliationTotal, 0);
  original.status = 'paid';
  const [included] = await groups(api, next, end, [{ ...pending, decision: 'include' }]);
  const snapshot = await calculate(api, next, end, settings, [included]);
  assert.equal(snapshot.reconciliationTotal, 150);
  assert.deepEqual(
    snapshot.items.map((x) => x.commissionAmount),
    [100, 50],
  );
  tables.orders[1].price = 5100;
  assert.equal((await groups(api, next, end, [included]))[0].decision, 'pending');
  tables.orders[1].price = 5000;
  tables.internal_commission_runs.push({
    ...original,
    id: 'new',
    status: 'locked',
    period_start: next,
    period_end: end,
    metrics: snapshot.metrics,
  });
  for (const item of snapshot.items)
    tables.internal_commission_run_items.push({
      run_id: 'new',
      recipient_key: item.recipientKey,
      source_period_start: item.sourcePeriodStart,
      basis_amount: item.basisAmount,
      commission_amount: item.commissionAmount,
    });
  const later = () => groups(api, '2026-01-28', '2026-02-27');
  assert.equal((await later())[0].delta.totalCommission, 90);
  tables.orders.pop();
  assert.deepEqual(await later(), []);
  tables.orders[1].status = 'cancelled';
  const [lower] = await later();
  assert.equal(lower.canInclude, false);
  assert.equal(lower.delta.totalCommission, -150);
  console.log(
    'PASS owner-only routes, WIB cutoff, stale approvals, no duplicate carry-forward and negative difference review',
  );
}
await verifyCarryForward();
