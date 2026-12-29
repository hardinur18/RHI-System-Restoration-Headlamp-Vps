begin;
-- A reassignment stops matching the old technician's orders filter.
-- Deliver a separate, durable signal to both assignees in the same transaction.
create table if not exists public.rhi_visit_changes (
  id uuid primary key default gen_random_uuid(),
  technician_id text not null,
  order_id text not null,
  visit_date date,
  visit_time text,
  kind text not null,
  urgent boolean not null default false,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz
);
create index if not exists rhi_visit_unread on public.rhi_visit_changes (technician_id,created_at)
  where urgent and acknowledged_at is null;
alter table public.rhi_visit_changes enable row level security;
revoke all on public.rhi_visit_changes from public,anon,authenticated;
grant select on public.rhi_visit_changes to authenticated;
grant select,insert,update on public.rhi_visit_changes to service_role;
drop policy if exists own_visit_changes on public.rhi_visit_changes;
create policy own_visit_changes on public.rhi_visit_changes for select to authenticated
  using (technician_id = (select auth.uid())::text);
do $$ begin
  if exists (select from pg_publication where pubname = 'supabase_realtime' and not puballtables)
    and not exists (select from pg_publication_tables where pubname='supabase_realtime'
      and schemaname='public' and tablename='rhi_visit_changes') then
    alter publication supabase_realtime add table public.rhi_visit_changes;
  end if;
end $$;

-- A final transition must come from the server's reviewed QC write. Ordinary
-- edits to previously completed orders (e.g. finance) stay possible.
create or replace function public.rhi_require_pic_review() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  previous text;
  target text;
begin
  previous := case when old.status='processing' then coalesce(old.payload->>'technicianStatus',old.photos->>'_status',old.status)
                   when old.status='pending' then coalesce(old.photos->>'_status',old.status) else old.status end;
  target := case when new.status='processing' then coalesce(new.payload->>'technicianStatus',new.photos->>'_status',new.status)
                 when new.status='pending' then coalesce(new.photos->>'_status',new.status) else new.status end;
  if lower(trim(target)) in ('done','completed','selesai') and
      coalesce(lower(trim(previous)),'') not in ('done','completed','selesai') then
    if current_user in ('authenticated','anon') or tg_op <> 'UPDATE'
       or coalesce(previous,'') not in ('qc','teknisi_completed')
       or new.payload#>>'{qcReview,decision}' is distinct from 'approved'
       or not exists (select from public.profiles p
            where p.id::text = new.payload#>>'{qcReview,by}' and p.status = 'active'
              and lower(trim(p.role)) in ('admin pic','admin_pic','admin')) then
      raise exception 'Selesai hanya melalui QC oleh PIC.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists rhi_require_pic_review on public.orders;
create trigger rhi_require_pic_review before insert or update on public.orders
  for each row execute function public.rhi_require_pic_review();

create or replace function public.rhi_signal_visit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  previous text;
  reason text;
  was_active boolean;
  is_active boolean;
begin
  previous := case when old.status='processing'
    then coalesce(nullif(old.payload->>'technicianStatus',''),old.photos->>'_status','working')
    when old.status='pending' then coalesce(old.photos->>'_status','pending')
    else old.status end;
  was_active := previous in ('pending','waiting','otw','working','processing');
  is_active := new.status in ('pending','waiting','otw','working','processing');
  if old.technician_id is not null and was_active then
    reason := case
      when tg_op='DELETE' then 'removed'
      when new.status in ('cancelled','canceled','cancel','batal') then 'cancelled'
      when new.status in ('reschedule','rescheduled') then 'reschedule'
      when old.technician_id is distinct from new.technician_id then 'reassigned'
      when (old.service_date,old.service_time) is distinct from (new.service_date,new.service_time) then 'moved'
      when (old.address,old.maps_url,old.lat,old.lng) is distinct from (new.address,new.maps_url,new.lat,new.lng) then 'address'
      else null end;
    if reason is not null then
      insert into public.rhi_visit_changes(technician_id,order_id,visit_date,visit_time,kind,urgent)
        values(old.technician_id,old.id,old.service_date,old.service_time,reason,
          previous in ('otw','working','processing') and not
            (reason='reschedule' and new.payload->>'deferredByTechnicianAt' is distinct from old.payload->>'deferredByTechnicianAt'));
    end if;
  end if;
  if new.technician_id is not null then
    if is_active and (old.technician_id is distinct from new.technician_id or not coalesce(was_active,false)) then
      insert into public.rhi_visit_changes(technician_id,order_id,visit_date,visit_time,kind)
        values(new.technician_id,new.id,new.service_date,new.service_time,'assigned');
    elsif reason is null and (old.status is distinct from new.status or
        old.payload->'qcReview' is distinct from new.payload->'qcReview') then
      insert into public.rhi_visit_changes(technician_id,order_id,visit_date,visit_time,kind)
        values(new.technician_id,new.id,new.service_date,new.service_time,'status');
    end if;
  end if;
  return null;
end $$;
revoke all on function public.rhi_signal_visit() from public,anon,authenticated;
drop trigger if exists rhi_signal_visit on public.orders;
create trigger rhi_signal_visit after insert or update or delete on public.orders
  for each row execute function public.rhi_signal_visit();
commit;
