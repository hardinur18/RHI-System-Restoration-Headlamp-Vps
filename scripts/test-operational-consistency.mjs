// A disposable, in-memory PostgreSQL instance. Never uses a connection string.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { visitPatch, registerOperationalWrites } from '../supabase/functions/server/operational_writes.ts';
const { PGlite } = await import(process.env.RHI_PGLITE || '@electric-sql/pglite');
const db = new PGlite();
const migration = (name) => db.exec(readFileSync('supabase/migrations/' + name + '.sql', 'utf8'));
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create publication supabase_realtime;
    create table leads(id text primary key,status text,cs_id text,advertiser_id text,name text,phone text);
    create table profiles(id uuid primary key);
    create table orders(id text primary key,status text);
    create table branches(id text primary key);
    create table areas(id text primary key);
    insert into branches values ('branch');
    insert into leads values('lead','Pending','cs',null,'Test','000');
    insert into orders values ('order','pending');
  `);
  await migration('20260412_add_prospect_bookings');
  for (let i = 0; i < 2; i++) await migration('202612282300_operational_consistency');
  const row = async (sql) => (await db.query(sql)).rows[0];
  assert.equal(
    (
      await row(
        "select has_function_privilege('authenticated','rhi_save_booking(jsonb,timestamptz,jsonb,text,text)','execute') as ok",
      )
    ).ok,
    false,
  );
  await migration('202612282310_backup_health');
  const healthSql = execFileSync('python3', ['-B', 'deploy/test-backup-health.py'], { encoding: 'utf8' });
  await db.exec(healthSql);
  await db.exec(healthSql);
  const health = await row('select * from rhi_backup_health');
  assert.deepEqual(health.problems, []);
  assert.equal(health.disk_used_percent, 70);
  assert.equal((await row('select count(*)::int as n from rhi_backup_health')).n, 1);
  let getHealth;
  let isOwner = false;
  let verified = true;
  registerOperationalWrites(
    {
      get: (_, fn) => {
        getHealth = fn;
      },
      post: () => {},
    },
    {
      requireAuthorizedRequester: async () => ({
        requester: {
          isOwner,
          authUser: { id: 'person' },
          profile: verified ? { id: 'person', role: isOwner ? 'Owner' : 'CS' } : null,
        },
      }),
      supabase: {
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: health }) }) }) }),
      },
    },
  );
  const context = { header: () => {}, json: (data, status = 200) => ({ data, status }) };
  assert.equal((await getHealth(context)).status, 403);
  isOwner = true;
  assert.equal((await getHealth(context)).data.disk_used_percent, 70);
  verified = false;
  assert.equal((await getHealth(context)).status, 503);
  console.log(
    'PASS backup freshness, Google consent, low disk, failure, SQL summary and owner notice access',
  );
  const lead = await row('select * from leads');
  const booking = {
    id: 'booking',
    lead_id: 'lead',
    customer_phone: '000',
    customer_name: 'Revised',
    status: 'tentative',
    schedule_date: '2026-12-29',
    schedule_time: '08:00',
    branch_id: 'branch',
  };
  const save = async (patch = {}, prev = null) =>
    (
      await db.query(`select rhi_save_booking($1,$2,$3,'cs','CS') as result`, [
        JSON.stringify({ ...booking, ...patch }),
        prev,
        JSON.stringify(lead),
      ])
    ).rows[0].result;
  await assert.rejects(save({ branch_id: 'invalid' }), { code: '23503' });
  assert.deepEqual(await row('select * from leads'), lead);
  const first = await save();
  assert.equal(first.lead.status, 'Booking');
  Object.assign(lead, first.lead);
  await assert.rejects(save({ id: 'second' }), { code: '40001' });
  const edit = await save({ schedule_time: '10:00' }, first.booking.updated_at);
  assert.equal(edit.booking.schedule_time, '10:00');
  await assert.rejects(save({ schedule_time: '12:00' }, first.booking.updated_at), { code: '40001' });
  const cancel = await save({ status: 'cancelled' }, edit.booking.updated_at);
  assert.equal(cancel.lead.status, 'Pending');
  assert.equal(cancel.booking.status, 'cancelled');
  await db.exec("update orders set status='reschedule'");
  assert.equal(
    (await db.query("update orders set status='otw' where revision=0 returning *")).rows.length,
    0,
  );
  assert.deepEqual(await row('select status,revision::int from orders'), {
    status: 'reschedule',
    revision: 1,
  });
  // Exercise registered HTTP handlers with a local RPC and a simulated competing PIC edit.
  const posts = new Map();
  let version = 0;
  let picEdited = false;
  let lastPatch;
  const client = {
    async rpc(name, args) {
      assert.equal(name, 'rhi_save_booking');
      const values = [
        JSON.stringify(args.p_booking),
        args.p_previous,
        JSON.stringify(args.p_lead),
        args.p_actor,
        args.p_role,
      ];
      return {
        data: (await db.query('select rhi_save_booking($1,$2,$3,$4,$5) as data', values)).rows[0].data,
      };
    },
    from(table) {
      assert.equal(table, 'orders');
      const filters = {};
      let patch;
      return {
        select() {
          return this;
        },
        eq(key, value) {
          filters[key] = value;
          return this;
        },
        update(values) {
          patch = values;
          return this;
        },
        async maybeSingle() {
          assert.equal(filters.technician_id, 'tech');
          assert.equal(filters.id, 'order');
          if (picEdited && patch) version++;
          if (filters.revision !== version) return { data: null };
          if (!patch)
            return { data: { revision: version, status: 'pending', photos: { payment: ['original'] } } };
          lastPatch = patch;
          return { data: { status: patch.status, revision: ++version } };
        },
      };
    },
  };
  registerOperationalWrites(
    { get() {}, post: (key, handler) => posts.set(key.split('/').pop(), handler) },
    {
      supabase: client,
      async requireAuthorizedRequester(_, keys) {
        const id = keys[0] === 'leads.edit' ? 'cs' : 'tech';
        const role = id === 'cs' ? 'CS' : 'Teknisi';
        return { requester: { role, profile: { role, id }, authUser: { id }, permissions: new Set(keys) } };
      },
      async assertNoBlockingLeadDuplicate() {},
      async logActivity() {},
      runBackgroundTask() {},
    },
  );
  const send = (route, data) => posts.get(route)({ ...context, req: { json: async () => data } });
  const saved = await send('save-booking', {
    lead: await row('select * from leads'),
    booking: { ...booking, id: 'next' },
  });
  assert.equal(saved.data.booking.id, 'next');
  const travel = { id: 'order', technicianId: 'tech', revision: 0, status: 'otw' };
  assert.equal((await send('visit-status', travel)).status, 200);
  assert.deepEqual(Object.keys(lastPatch).sort(), ['payload', 'start_travel_at', 'status']);
  assert.equal((await send('visit-status', travel)).status, 409);
  picEdited = true;
  assert.equal((await send('visit-status', { ...travel, revision: 1 })).status, 409);
  console.log('PASS registered booking and visit handlers with concurrent assignment changes');
  const now = '2026-12-28T09:00:00Z';
  const order = {
    status: 'working',
    photos: { payment: ['proof'], before: ['start'] },
    notes: 'CS',
    payload: { startedAt: '2026-12-28T08:00:00Z' },
  };
  const qc = visitPatch(
    order,
    { status: 'qc', report: { afterPhotos: ['one', 'two'], signature: 'signed' } },
    now,
  );
  assert.equal(qc.payload.durationMinutes, 60);
  assert.deepEqual(qc.photos.payment, ['proof']);
  assert.deepEqual(qc.photos.before, ['start']);
  assert.equal(visitPatch(order, { status: 'qc' }, now), undefined);
  assert.equal(
    visitPatch(order, { status: 'reschedule', report: { notes: 'Hujan' } }, now).cancel_reason_note,
    'Hujan',
  );
  console.log(
    'PASS booking rollback, create, concurrent edit, cancellation, grants, revision and technician report',
  );
} finally {
  await db.close();
}
