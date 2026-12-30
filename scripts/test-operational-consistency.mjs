import { build } from 'esbuild';
import { orderWrite } from '../supabase/functions/server/order_policy.ts';
import { isInProgress } from '../src/app/data/visitPolicy.ts';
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
      get: (path, fn) => {
        if (path.endsWith('/backup-health')) getHealth = fn;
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

  const actor = {
    role: 'Admin PIC',
    profile: { role: 'Admin PIC', id: 'pic' },
    authUser: { id: 'pic' },
    permissions: new Set(['order.status.edit', 'order.status.mark_done']),
  };
  const review = { revision: 4, qcReview: { decision: 'approve' } };
  const submitted = { ...qc, revision: 4, photos: { ...qc.photos, payment: ['https://storage.example.test/payment.jpg'] } };
  for (const role of ['CS', 'Teknisi', 'Owner', 'Super Admin', 'Finance']) {
    assert.equal(orderWrite(submitted, review, { ...actor, role }).code, 403);
    assert.equal(orderWrite(submitted, { status: 'done', revision: 4 }, { ...actor, role }).code, 403);
  }
  assert.equal(orderWrite(null, { status: 'done' }, actor).code, 403);
  assert.equal(
    orderWrite(null, { status: 'processing', payload: { technicianStatus: 'completed' } }, actor).code,
    403,
  );
  assert.equal(orderWrite(null, { status: 'pending', photos: { _status: 'done' } }, actor).code, 403);
  assert.equal(orderWrite({ ...submitted, status: 'pending' }, review, actor).code, 409);
  assert.equal(orderWrite(submitted, { ...review, revision: 3 }, actor).code, 409);
  assert.equal(orderWrite(submitted, review, actor).patch.status, 'done');
  assert.equal(orderWrite({ ...submitted, status: 'teknisi_completed' }, review, actor).patch.status, 'done');
  assert.equal(
    orderWrite({ ...submitted, status: 'done' }, { payment_status: 'paid' }, actor).patch.payment_status,
    'paid',
  );
  const missing = { ...submitted, photos: { ...submitted.photos, paymentDeleted: true } };
  assert.equal(orderWrite(missing, { ...review, photos: submitted.photos }, actor).code, 422);
  for (const note of ['', '   ', 'x'.repeat(501)]) {
    assert.equal(orderWrite(missing, {revision:4,qcReview:{decision:'approve',note}}, actor).code,422);
  }
  const explained = orderWrite(missing, {revision:4,qcReview:{decision:'approve',note:' Verifikasi via WA '}}, actor).patch;
  assert.equal(explained.payload.qcReview.note,'Verifikasi via WA');
  assert.equal(explained.payload.qcReview.withPaymentPhoto,false);
  const approved = orderWrite(submitted, {...review, payment_status:'paid'}, actor).patch;
  assert.equal(approved.payload.qcReview.decision,'approved');
  assert.equal(approved.payload.qcReview.by,'pic');
  assert.equal(approved.payload.qcReview.revision,4);
  assert.ok(Date.parse(approved.payload.qcReview.at));
  assert.equal(approved.payload.qcReview.withPaymentPhoto,true);
  assert.equal(approved.payment_status,undefined);
  assert.deepEqual(approved.photos.payment,submitted.photos.payment);
  for (const decision of ['processing','reschedule','cancelled']) {
    const input = {revision:4,qcReview:{decision,reason:'Lainnya',note:'Permintaan pelanggan'}};
    assert.equal(orderWrite(submitted, input, {...actor,role:'CS'}).code,403);
    assert.equal(orderWrite(submitted, {...input,revision:3}, actor).code,409);
    assert.equal(orderWrite({...submitted,status:'done'}, input, actor).code,409);
    const result = orderWrite({...submitted,status:'processing',payload:{technicianStatus:'qc'}}, input, actor).patch;
    assert.equal(result.status,decision);
    assert.equal(result.payload.technicianStatus,decision==='processing'?'working':decision);
    assert.equal(result.photos._status,undefined);
    assert.equal(result.payment_status,undefined);
    if (decision!=='processing') {
      assert.equal(result.cancel_reason_note,'Permintaan pelanggan');
      assert.equal(result.is_followed_up,false);
      for (const reason of ['', 'Lainnya'])
        assert.equal(orderWrite(submitted,{revision:4,qcReview:{decision,reason}},actor).code,422);
    }
  }
  assert.equal(orderWrite(submitted,{revision:4,qcReview:{decision:'pending'}},actor).code,422);
  assert.equal(orderWrite(submitted,{revision:4,status:'cancelled'},actor).code,409);
  console.log('PASS PIC approval, stored proof, mandatory reason, QC transitions and revision guard');
  const correction = orderWrite(
    submitted,
    { revision: 4, qcReview: { decision: 'correct', note: 'Foto buram' } },
    actor,
  ).patch;
  assert.equal(correction.status, 'qc');
  assert.equal(
    visitPatch(correction, { status: 'qc', report: { afterPhotos: ['a', 'b'] } }, now).payload.qcReview
      .decision,
    'resubmitted',
  );
  assert.equal(visitPatch(submitted, { status: 'done' }, now), undefined);
  assert.equal(visitPatch({ status: 'otw' }, { status: 'reschedule' }, now), undefined);
  assert.equal(
    visitPatch({ status: 'otw' }, { status: 'reschedule', report: { notes: 'Banjir' } }, now).status,
    'reschedule',
  );
  for (const status of ['qc', 'teknisi_completed', 'pending', 'cancelled', 'reschedule', 'done'])
    assert.equal(isInProgress({ status }), false);
  for (const status of ['otw', 'working', 'processing']) assert.equal(isInProgress({ status }), true);
  console.log('PASS PIC-only review, corrections, shift eligibility and OTW deferral');
  const { outputFiles } = await build({
    entryPoints: ['supabase/functions/server/app_data_routes.tsx'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
  });
  const { registerAppDataRoutes } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  );
  let saveOrder,
    createOrder,
    acting = actor,
    race = false;
  const app = {
    get() {},
    delete() {},
    post(_, handler) {
      createOrder = handler;
    },
    put(_, handler) {
      saveOrder = handler;
    },
  };
  const orderLogs = [];
  let dbOrder = submitted;
  registerAppDataRoutes(app, {
    requireAuthorizedRequester: async () => ({ requester: acting }),
    logActivity: async (...args) => { orderLogs.push(args); },
    runBackgroundTask() {},
    getHttpErrorStatus: () => 500,
    supabase: {
      from: () => {
        let changes;
        const match = {};
        return {
          select() {
            return this;
          },
          eq(key, value) {
            match[key] = value;
            return this;
          },
          update(data) {
            changes = data;
            return this;
          },
          async single() {
            assert.equal(match.id, 'A');
            if (!changes) return { data: dbOrder };
            if (race || match.revision !== String(dbOrder.revision)) return { error: { code: 'PGRST116' } };
            dbOrder = { ...dbOrder, ...changes, revision: dbOrder.revision + 1 };
            return { data: dbOrder };
          },
        };
      },
    },
  });
  const requestOrder = (body) => ({
    ...context,
    req: { param: (key) => (key === 'type' ? 'orders' : 'A'), json: async () => body },
  });
  assert.equal((await createOrder(requestOrder({ status: 'done' }))).status, 403);
  acting = { ...actor, role: 'CS' };
  assert.equal((await saveOrder(requestOrder(review))).status, 403);
  acting = actor;
  race = true;
  assert.equal((await saveOrder(requestOrder(review))).status, 409);
  race = false;
  assert.equal((await saveOrder(requestOrder(review))).data.row.status, 'done');
  assert.equal((await saveOrder(requestOrder(review))).status, 409);
  assert.equal(orderLogs.length,1);
  assert.match(orderLogs[0][2],/QC disetujui PIC/);
  const manual = { revision: 4, qcReview: { decision: 'manual', note: '  Bukti diterima melalui WA  ' } };
  const active = { ...submitted, status: 'working', payment_status: 'unpaid', photos: { payment: ['proof'] } };
  for (const role of ['Owner', 'Super Admin', 'CS', 'Teknisi', 'Finance'])
    assert.equal(orderWrite(active, manual, { ...actor, role }).code, 403);
  for (const permission of actor.permissions)
    assert.equal(orderWrite(active, manual, { ...actor, permissions: new Set([permission]) }).code, 403);
  for (const status of ['qc','teknisi_completed','cancelled','reschedule','done'])
    assert.equal(orderWrite({ ...active, status }, manual, actor).code, 409);
  for (const note of ['', '   ', null, 'a'.repeat(501)])
    assert.equal(orderWrite(active, {revision:4, qcReview:{decision:'manual', note}}, actor).code, 422);
  const proofUrl = 'https://storage.example.test/pay/123.jpg';
  const quick = { revision: 4, qcReview: { decision: 'manual', note: '' } };
  const proofPhotos = { payment: [proofUrl] };
  for (const photos of [null, {}, {before:[proofUrl]}, {payment:[]}, {payment:[null,'  ','invalid']},
    {payment:[proofUrl],paymentDeleted:true}]) {
    // Only proof already saved on this order counts, never proof supplied by the request.
    assert.equal(orderWrite({...active,photos}, {...quick,photos:proofPhotos}, actor).code,422);
  }
  const withProof = { ...active, photos:proofPhotos };
  assert.equal(orderWrite(withProof, quick, {...actor,role:'CS'}).code,403);
  assert.equal(orderWrite(withProof, {...quick,revision:3}, actor).code,409);
  assert.equal(orderWrite({...withProof,status:'qc'}, quick, actor).code,409);
  for (const payment of [proofUrl, [null, proofUrl]]) {
    dbOrder = { ...withProof, photos:{payment} };
    const result = await saveOrder(requestOrder(quick));
    assert.equal(result.status,200);
    assert.equal(dbOrder.status,'done');
    assert.equal(dbOrder.payment_status,'unpaid');
    assert.deepEqual(dbOrder.photos.payment,payment);
    assert.equal(dbOrder.payload.qcReview.withPaymentPhoto,true);
    assert.match(dbOrder.payload.qcReview.note,/catatan otomatis/);
  }
  for (const status of ['pending','working','otw','processing']) {
    dbOrder = { ...active, status, payload: {} };
    const response = await saveOrder(requestOrder({ ...manual, payment_status:'paid' }));
    assert.equal(response.status,200);
    assert.equal(dbOrder.status,'done');
    assert.equal(dbOrder.payment_status,'unpaid');
    assert.deepEqual(dbOrder.photos.payment,['proof']);
    assert.equal(dbOrder.payload.qcReview.by,'pic');
    assert.equal(dbOrder.payload.qcReview.note,'Bukti diterima melalui WA');
    assert.equal((await saveOrder(requestOrder(manual))).status,409);
  }
  console.log('PASS registered order endpoints, competing edit and stale review');
  await db.exec(`
    alter table profiles add role text, add status text;
    insert into profiles values ('00000000-0000-0000-0000-000000000001','Admin PIC','active');
    create schema auth;
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    alter table orders add technician_id text, add service_date date, add service_time time,
      add address text, add maps_url text, add lat numeric, add lng numeric, add payload jsonb, add photos jsonb;
  `);
  for (let i = 0; i < 2; i++) await migration('202612291400_visit_changes');
  await db.exec(`
    alter table profiles add name text;
    alter table orders add payment_status text, add payment_type text, add payment_validation text,
      add payment_method_id text, add finished_at timestamptz;
    create table audit_logs(user_id uuid,user_name text,user_role text,action text,entity text,entity_id text,details text,metadata jsonb);
    grant select,update on orders to service_role;
    grant select on profiles to service_role;
    grant insert on audit_logs to service_role;
    insert into orders(id,status,payment_status) values ('manual','pending','unpaid'), ('closed','cancelled','unpaid');
  `);
  for (let i=0;i<2;i++) await migration('202612300900_pic_manual_completion');
  const manualPayload = { qcReview: {decision:'manual', by:'00000000-0000-0000-0000-000000000001', note:'Bukti diterima', revision:0} };
  const complete = (payload, id='manual', payment='unpaid') => db.query(
    "update orders set status='done',payload=$1,payment_status=$2 where id=$3", [JSON.stringify(payload),payment,id]);
  await db.exec('set role service_role');
  await assert.rejects(complete(manualPayload, 'closed'), /PIC/);
  await assert.rejects(complete(manualPayload, 'manual', 'paid'), /PIC/);
  for (const invalid of [{note:'   '},{revision:1},{by:'wrong'}])
    await assert.rejects(complete({qcReview:{...manualPayload.qcReview,...invalid}}), /PIC/);
  await complete(manualPayload);
  await db.exec('reset role');
  assert.equal((await row("select count(*)::int as n from audit_logs")).n,1);
  assert.equal((await row("select metadata->>'reason' as reason from audit_logs")).reason,'Bukti diterima');
  assert.equal((await row("select payment_status from orders where id='manual' and status='done' and finished_at is not null")).payment_status,'unpaid');
  const proofOrder = { ...withProof, revision:0 };
  const picId = manualPayload.qcReview.by;
  const proofPatch = orderWrite(proofOrder, {...quick,revision:0},
    {...actor,profile:{...actor.profile,id:picId},authUser:{id:picId}}).patch;
  await db.query("insert into orders(id,status,photos,payment_status) values ('proof','working',$1,'unpaid')",
    [JSON.stringify(proofPhotos)]);
  await db.exec('set role service_role');
  await complete(proofPatch.payload,'proof');
  await db.exec('reset role');
  assert.match((await row("select metadata->>'reason' as reason from audit_logs where entity_id='proof'")).reason,/catatan otomatis/);
  assert.equal((await row("select payment_status from orders where id='proof' and status='done'")).payment_status,'unpaid');
  console.log('PASS manual completion with and without proof, permissions, revision, payment and transactional audit');
  await db.exec(`
    insert into orders (id,status,technician_id,service_date,service_time)
      values ('a','pending','tech1','2026-12-29','08:00'),('b','pending','tech1','2026-12-29','10:00');
    update orders set status='otw' where id='a';
    update orders set technician_id='tech2' where id='a';
    update orders set status='cancelled' where id='b';
  `);
  const pending = 'select technician_id,kind from rhi_visit_changes where urgent and acknowledged_at is null';
  assert.deepEqual((await db.query(pending)).rows, [{ technician_id: 'tech1', kind: 'reassigned' }]);
  assert.equal(
    (
      await row(
        "select count(*)::int as n from rhi_visit_changes where technician_id='tech2' and kind='assigned'",
      )
    ).n,
    1,
  );
  await db.exec("update rhi_visit_changes set acknowledged_at=now() where technician_id='tech1' and urgent");
  assert.equal((await db.query(pending)).rows.length, 0);
  await db.exec("update orders set status='reschedule' where id='a'");
  assert.equal((await row(pending)).kind, 'reschedule');
  await db.exec("delete from orders where id='b'");
  await db.exec("insert into orders(id,status) values ('review','qc')");
  await assert.rejects(db.exec("update orders set status='done' where id='review'"), /PIC/);
  await assert.rejects(db.exec("insert into orders(id,status) values ('new','done')"), /PIC/);
  await db.exec(`update orders set status='done', payload='{"qcReview":{"decision":"approved","by":"00000000-0000-0000-0000-000000000001"}}'
    where id='review'; update orders set address='edited' where id='review'`);
  assert.equal((await row("select status from orders where id='review'")).status, 'done');
  assert.equal(
    orderWrite({ technician_id: 'a', revision: 1, status: 'otw' }, { technician_id: 'b', revision: 1 }, actor)
      .patch.status,
    'pending',
  );
  console.log('PASS notification migration, reassignment, acknowledgement and reschedule');
} finally {
  await db.close();
}
