import { visitStatus } from '../../../src/app/data/visitPolicy.ts';
import type { Hono } from 'npm:hono';
import type { PermissionKey } from '../../../src/app/data/permissions.ts';
import type { RequesterAccessContext } from './requester_access.ts';

type Dependencies = {
  supabase: any;
  requireAuthorizedRequester: (
    c: any,
    permissions: readonly PermissionKey[],
  ) => Promise<{ requester: RequesterAccessContext | null; response: any }>;
  assertNoBlockingLeadDuplicate: (data: Record<string, unknown>, ignoreId: string) => Promise<void>;
  logActivity: (name: string, action: string, detail: string, ip: string) => Promise<unknown>;
  runBackgroundTask: (label: string, task: Promise<unknown>) => void;
};

export function registerOperationalWrites(app: Hono, deps: Dependencies) {
  app.get('/make-server-f781cd00/operations/backup-health', async (c) => {
    const { requester, response } = await deps.requireAuthorizedRequester(c, []);
    if (!requester) return response;
    if (!requester.profile?.role || requester.profile.id !== requester.authUser.id)
      return c.json({ error: 'Profil belum terverifikasi. Coba kembali.' }, 503);
    if (!requester.isOwner) return c.json({ error: 'Khusus Owner.' }, 403);
    c.header('Cache-Control', 'private, no-store');
    const { data, error } = await deps.supabase
      .from('rhi_backup_health')
      .select('checked_at,problems,disk_used_percent,last_offsite_at,last_local_at')
      .eq('singleton', true)
      .maybeSingle();
    return error ? c.json({ error: 'Status backup tidak tersedia.' }, 503) : c.json(data);
  });

  app.post('/make-server-f781cd00/prospects/save-booking', async (c) => {
    const { requester, response } = await deps.requireAuthorizedRequester(c, ['leads.edit']);
    if (!requester) return response;
    if (!requester.profile?.role || requester.profile.id !== requester.authUser.id)
      return c.json({ error: 'Profil belum terverifikasi. Coba kembali.' }, 503);
    const input = await c.req.json().catch(() => null);
    const b = input?.booking;
    const lead = input?.lead;
    if (
      !b?.id ||
      !lead?.id ||
      b.lead_id !== lead.id ||
      !lead.status ||
      typeof b.customer_name !== 'string' ||
      typeof b.customer_phone !== 'string'
    ) {
      return c.json({ error: 'Periksa kembali data prospek dan booking.' }, 400);
    }
    if (b.status !== 'cancelled') {
      try {
        await deps.assertNoBlockingLeadDuplicate(
          {
            id: lead.id,
            name: b.customer_name.trim(),
            phone: b.customer_phone.trim(),
            status: 'Booking',
            cs_id: lead.cs_id,
          },
          lead.id,
        );
      } catch (e) {
        if (e instanceof Error && 'statusCode' in e && e.statusCode === 409)
          return c.json({ error: e.message }, 409);
        return c.json({ error: 'Verifikasi prospek belum berhasil. Coba lagi.' }, 503);
      }
    }
    const { data, error } = await deps.supabase.rpc('rhi_save_booking', {
      p_booking: b,
      p_previous: input.previous ?? null,
      p_lead: lead,
      p_actor: requester.authUser.id,
      p_role: requester.role ?? null,
    });
    if (error) {
      if (error.code === '42501') return c.json({ error: 'Tidak memiliki akses ke prospek.' }, 403);
      if (error.code === '40001')
        return c.json({ error: 'Prospek atau jadwal berubah. Buka kembali data terbaru.' }, 409);
      if (['23505', 'P0001', '23P01'].includes(error.code))
        return c.json({ error: 'Booking atau slot sudah digunakan. Perbarui jadwal dan cek kembali.' }, 409);
      return c.json({ error: 'Data booking belum dapat disimpan. Periksa isian dan coba lagi.' }, 400);
    }
    deps.runBackgroundTask(
      'audit booking',
      deps.logActivity(requester.actorName, 'Booking', b.id + ' ' + b.status, 'System'),
    );
    return c.json(data);
  });

  app.post('/make-server-f781cd00/mobile/visit-changes/:id/ack', async (c) => {
    const { requester, response } = await deps.requireAuthorizedRequester(c, ['teknisi.view_mobile']);
    if (!requester) return response;
    const { data, error } = await deps.supabase
      .from('rhi_visit_changes')
      .update({ acknowledged_at: new Date().toISOString() })
      .eq('id', c.req.param('id'))
      .eq('technician_id', requester.authUser.id)
      .eq('urgent', true)
      .is('acknowledged_at', null)
      .select('id')
      .maybeSingle();
    if (error) return c.json({ error: 'Konfirmasi gagal disimpan.' }, 503);
    return c.json({ acknowledged: !!data });
  });

  app.get('/make-server-f781cd00/operations/visit-changes', async (c) => {
    const { requester, response } = await deps.requireAuthorizedRequester(c, ['order.view']);
    if (!requester) return response;
    if (
      !requester.profile?.role ||
      requester.profile.id !== requester.authUser.id ||
      requester.role !== 'Admin PIC'
    )
      return c.json({ error: 'Khusus PIC.' }, 403);
    c.header('Cache-Control', 'private, no-store');
    const { data, error } = await deps.supabase
      .from('rhi_visit_changes')
      .select('id,order_id,kind,technician_id,created_at,visit_date,visit_time')
      .eq('urgent', true)
      .is('acknowledged_at', null)
      .order('created_at');
    if (error) return c.json({ error: 'Daftar konfirmasi belum tersedia.' }, 503);
    return c.json({ pending: data, now: Date.now() });
  });

  app.post('/make-server-f781cd00/mobile/visit-status', async (c) => {
    const { requester, response } = await deps.requireAuthorizedRequester(c, ['teknisi.view_mobile']);
    if (!requester) return response;
    if (!requester.profile?.role || requester.profile.id !== requester.authUser.id)
      return c.json({ error: 'Profil belum terverifikasi. Coba kembali.' }, 503);
    const input = await c.req.json().catch(() => null);
    if (!input?.id || !Number.isSafeInteger(input.revision) || !input.technicianId)
      return c.json({ error: 'Muat ulang jadwal terbaru.' }, 400);
    if (
      input.technicianId !== requester.authUser.id &&
      !(
        requester.isOwner ||
        (requester.permissions.has('order.status.edit') &&
          requester.permissions.has('technician_schedule.manage'))
      )
    )
      return c.json({ error: 'Penugasan tidak sesuai.' }, 403);

    const { data: row, error: readError } = await deps.supabase
      .from('orders')
      .select('status,payload,photos,notes,revision')
      .eq('id', input.id)
      .eq('technician_id', input.technicianId)
      .eq('revision', input.revision)
      .maybeSingle();
    const conflict = () => c.json({ error: 'Pesanan sudah berubah. Periksa jadwal terbaru.' }, 409);
    if (readError) return c.json({ error: 'Belum dapat memeriksa jadwal.' }, 503);
    if (!row) return conflict();
    const patch = visitPatch(row, input, new Date().toISOString());
    if (!patch) return c.json({ error: 'Perubahan tahap atau dokumentasi tidak sesuai.' }, 422);
    const { data, error } = await deps.supabase
      .from('orders')
      .update(patch)
      .eq('id', input.id)
      .eq('revision', row.revision)
      .eq('technician_id', input.technicianId)
      .select('revision,status')
      .maybeSingle();
    if (error) return c.json({ error: 'Status gagal disimpan.' }, 500);
    if (!data) return conflict();
    deps.runBackgroundTask(
      'audit visit',
      deps.logActivity(requester.actorName, 'Visit', input.id + ' ' + data.status, 'System'),
    );
    return c.json({ ...patch, ...data });
  });
}

export function visitPatch(row: any, input: any, now: string) {
  const { status, report = {}, location } = input;
  const current = visitStatus(row);
  const allowed: Record<string, string[]> = {
    pending: ['otw'],
    otw: ['otw', 'working', 'reschedule'],
    working: ['working', 'qc', 'reschedule'],
    qc: ['qc'],
  };
  if (!Object.hasOwn(allowed, current) || !allowed[current].includes(status) || !report) return;
  const payload = { ...row.payload, technicianStatus: status };
  const patch: Record<string, unknown> = { status, payload };
  const photos = { ...row.photos };
  const links = (v: unknown, n: number) =>
    Array.isArray(v) && v.length >= n && v.every((u) => typeof u === 'string' && u.trim());
  const point =
    location && Number.isFinite(location.lat) && Number.isFinite(location.lng)
      ? { lat: location.lat, lng: location.lng }
      : null;
  if (status === 'otw' && current === 'pending') patch.start_travel_at = now;
  if (current === 'otw' && status === 'working') {
    if (!links(report.beforePhotos, 1) || report.beforePhotos.length > 2) return;
    patch.photos = { ...photos, before: report.beforePhotos };
    patch.start_work_at = payload.startedAt = now;
    payload.startLocation = point;
  }
  if (
    (status === 'reschedule' || (current === status && status !== 'qc')) &&
    (typeof report.notes !== 'string' || !report.notes.trim())
  )
    return;
  if (status === 'qc') {
    if (!links(report.afterPhotos, 2) || report.afterPhotos.length !== 2) return;
    photos.after = report.afterPhotos;
    if (current === 'qc' && payload.qcReview?.decision === 'correction')
      payload.qcReview = { ...payload.qcReview, decision: 'resubmitted', resubmittedAt: now };
    if (current !== 'qc') {
      if (typeof report.signature !== 'string' || !report.signature) return;
      photos.signature = [report.signature];
      patch.finished_at = payload.finishedAt = now;
      payload.endLocation = point;
      const start = Date.parse(payload.startedAt);
      payload.durationMinutes = Number.isFinite(start)
        ? Math.max(0, Math.floor((Date.parse(now) - start) / 60000))
        : 0;
    }
    patch.photos = photos;
  }
  if (typeof report.notes === 'string' && report.notes.trim()) {
    patch.notes = (row.notes ? row.notes + '\n\n[Teknisi]: ' : '') + report.notes;
    payload.completionNotes = report.notes;
    if (status === 'reschedule') {
      patch.cancel_reason_note = report.notes;
      payload.deferredByTechnicianAt = now;
    }
  }
  return patch;
}
