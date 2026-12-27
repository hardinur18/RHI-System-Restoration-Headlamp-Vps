-- Follow-up is independent of order edits. Every return to Jadwal Ulang starts a new cycle.
begin;
create schema if not exists rhi_followup;
revoke all on schema rhi_followup from public, anon, authenticated;

create table if not exists rhi_followup.cycles (
  order_id text primary key references public.orders(id) on delete cascade,
  cycle_id uuid not null default gen_random_uuid(),
  started_at timestamptz,
  source text not null default 'transition'
);
create table if not exists rhi_followup.events (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id) on delete cascade,
  cycle_id uuid not null,
  actor_id uuid not null,
  actor_name text not null,
  recorded_at timestamptz not null default clock_timestamp(),
  outcome text not null check (outcome in ('unanswered','callback','undecided')),
  next_at timestamptz not null check (isfinite(next_at) and next_at > recorded_at),
  note text check (length(note) <= 500)
);
create index if not exists followup_order_history on rhi_followup.events(order_id, recorded_at desc);
revoke all on all tables in schema rhi_followup from public, anon, authenticated;

create or replace function rhi_followup.track_cycle() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into rhi_followup.cycles(order_id, started_at) values(new.id, clock_timestamp())
    on conflict (order_id) do update set cycle_id = excluded.cycle_id,
      started_at = excluded.started_at, source = excluded.source;
  end if;
  return new;
end $$;
drop trigger if exists rhi_track_reschedule on public.orders;
create trigger rhi_track_reschedule after insert or update of status on public.orders
  for each row when (new.status = 'reschedule') execute function rhi_followup.track_cycle();

-- Older orders have no status timestamp. Use only a documented transition when
-- available, otherwise expose the original appointment as an estimate, never as an event.
with last_change as (
  select distinct on (a.entity_id) a.entity_id, a.created_at, a.metadata->>'newStatus' as status
  from public.audit_logs a join public.orders o on o.id = a.entity_id and o.status = 'reschedule'
  where a.entity = 'Pesanan' and a.action = 'UPDATE' and a.created_at >= o.created_at
    and a.metadata->>'previousStatus' <> a.metadata->>'newStatus'
  order by a.entity_id, a.created_at desc
)
insert into rhi_followup.cycles(order_id, started_at, source)
select o.id,
  case when o.is_followed_up and o.followed_up_at is not null and o.followed_up_at >= coalesce(a.created_at, o.created_at) then o.followed_up_at
       else a.created_at end,
  case when o.is_followed_up and o.followed_up_at is not null and o.followed_up_at >= coalesce(a.created_at, o.created_at) then 'legacy_contact'
       when a.created_at is not null then 'audit' else 'appointment' end
from public.orders o left join last_change a on a.entity_id = o.id and a.status = 'reschedule'
where o.status = 'reschedule' on conflict (order_id) do nothing;

-- Mirror the requester access precedence: active profile, custom grants, role, defaults.
create or replace function rhi_followup.actor(p_write boolean)
returns public.profiles language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.profiles;
  permissions jsonb;
  custom jsonb;
begin
  select * into actor from public.profiles where id = auth.uid() and status = 'active';
  if actor.role = 'Owner' then return actor; end if;
  if actor.role is null or actor.role not in ('Admin PIC','Super Admin','CS') then
    raise insufficient_privilege;
  end if;
  select value into custom from public.kv_store_f781cd00
    where key in ('user_perms:' || actor.id, 'user_permission:' || actor.id)
    order by (key = 'user_perms:' || actor.id) desc limit 1;
  if custom is not null then
    permissions := coalesce(custom->'perms', custom->'permissions', custom);
  else
    select value->actor.role into permissions from public.kv_store_f781cd00
      where key = 'global_role_perms:11111111-1111-4111-a111-111111111111';
    permissions := coalesce(permissions, '["order.view","order.edit"]'::jsonb);
  end if;
  if jsonb_typeof(permissions) <> 'array' or not (permissions ? 'order.view')
    or (p_write and not (permissions ? 'order.edit')) then
    raise insufficient_privilege;
  end if;
  return actor;
end $$;

create or replace function public.rhi_reschedule_queue()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor public.profiles := rhi_followup.actor(false);
begin
  return (select coalesce(jsonb_agg(row_to_json(q)), '[]'::jsonb) from (
    select o.id, o.customer_name, o.cs_id, p.name as cs_name, p.status as cs_status,
      o.service_date, o.service_time, o.price, o.cancel_reason, o.cancel_reason_note,
      c.cycle_id, c.started_at, c.source, e.id as latest_id, e.recorded_at, e.next_at, e.outcome
    from public.orders o join rhi_followup.cycles c on c.order_id = o.id
    left join public.profiles p on p.id::text = o.cs_id
    left join lateral (
      select * from rhi_followup.events e where e.order_id = o.id and e.cycle_id = c.cycle_id
      order by e.recorded_at desc limit 1
    ) e on true
    where o.status = 'reschedule' and (actor.role <> 'CS' or o.cs_id = actor.id::text)
  ) q);
end $$;

create or replace function public.rhi_reschedule_history(p_order_id text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor public.profiles := rhi_followup.actor(false);
begin
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'cycle_id', e.cycle_id, 'actor_name', e.actor_name, 'recorded_at', e.recorded_at,
    'outcome', e.outcome, 'next_at', e.next_at, 'note', e.note
  ) order by e.recorded_at desc), '[]'::jsonb)
  from rhi_followup.events e join public.orders o on o.id = e.order_id
  where e.order_id = p_order_id and (actor.role <> 'CS' or o.cs_id = actor.id::text));
end $$;

create or replace function public.rhi_record_reschedule_contact(
  p_order_id text, p_cycle_id uuid, p_latest_id uuid, p_outcome text, p_next_at timestamptz, p_note text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  actor public.profiles := rhi_followup.actor(true);
  latest uuid;
  event_id uuid;
begin
  perform 1 from public.orders where id = p_order_id and status = 'reschedule'
    and (actor.role <> 'CS' or cs_id = actor.id::text) for update;
  if not found or not exists(select 1 from rhi_followup.cycles where order_id = p_order_id and cycle_id = p_cycle_id)
    then raise exception 'RHI_STALE_ORDER'; end if;
  select id into latest from rhi_followup.events where order_id = p_order_id and cycle_id = p_cycle_id
    order by recorded_at desc limit 1;
  if latest is distinct from p_latest_id then raise exception 'RHI_STALE_ORDER'; end if;
  insert into rhi_followup.events(order_id, cycle_id, actor_id, actor_name, outcome, next_at, note)
    values (p_order_id, p_cycle_id, actor.id, coalesce(actor.name, actor.role), p_outcome, p_next_at, nullif(trim(p_note), ''))
    returning id into event_id;
  return event_id;
end $$;

revoke all on function public.rhi_reschedule_queue(), public.rhi_reschedule_history(text),
  public.rhi_record_reschedule_contact(text, uuid, uuid, text, timestamptz, text) from public, anon;
grant execute on function public.rhi_reschedule_queue(), public.rhi_reschedule_history(text),
  public.rhi_record_reschedule_contact(text, uuid, uuid, text, timestamptz, text) to authenticated;
notify pgrst, 'reload schema';
commit;
