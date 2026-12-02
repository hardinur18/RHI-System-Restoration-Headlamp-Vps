-- Owner-only internal commission ledger.
-- All client access is routed through the Edge Function/service role. This keeps
-- agreements, period snapshots and payment state private from operational roles.

create table if not exists public.internal_commission_agreements (
  id uuid primary key default gen_random_uuid(),
  effective_from date not null,
  effective_to date,
  avit_user_id text not null,
  nida_user_id text not null,
  adit_advertiser_id text not null,
  avit_rate numeric(7,4) not null default 2,
  nida_rate numeric(7,4) not null default 1,
  adit_tiers jsonb not null default '[]'::jsonb,
  status text not null default 'active',
  created_by uuid,
  created_by_name text not null default '',
  updated_by uuid,
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint internal_commission_agreements_dates check (effective_to is null or effective_to >= effective_from),
  constraint internal_commission_agreements_rates check (avit_rate >= 0 and nida_rate >= 0),
  constraint internal_commission_agreements_status check (status in ('active', 'inactive')),
  constraint internal_commission_agreements_effective_from_unique unique (effective_from)
);

create table if not exists public.internal_commission_runs (
  id uuid primary key default gen_random_uuid(),
  period_start date not null,
  period_end date not null,
  status text not null default 'draft',
  source_snapshot_at timestamptz not null default now(),
  agreement_snapshot jsonb not null default '{}'::jsonb,
  metrics jsonb not null default '{}'::jsonb,
  base_commission_total numeric(15,2) not null default 0,
  reconciliation_total numeric(15,2) not null default 0,
  grand_total numeric(15,2) not null default 0,
  notes text not null default '',
  calculated_by uuid,
  calculated_by_name text not null default '',
  reviewed_at timestamptz,
  reviewed_by uuid,
  reviewed_by_name text not null default '',
  locked_at timestamptz,
  locked_by uuid,
  locked_by_name text not null default '',
  paid_at timestamptz,
  paid_by uuid,
  paid_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint internal_commission_runs_dates check (period_end >= period_start),
  constraint internal_commission_runs_status check (status in ('draft', 'review', 'locked', 'paid')),
  constraint internal_commission_runs_period_unique unique (period_start, period_end)
);

create table if not exists public.internal_commission_run_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.internal_commission_runs(id) on delete cascade,
  recipient_key text not null,
  recipient_user_id text not null,
  recipient_name text not null default '',
  order_id text not null,
  item_kind text not null default 'base',
  source_period_start date not null,
  source_period_end date not null,
  lead_date date not null,
  completed_date date,
  advertiser_id text,
  order_status text not null default '',
  basis_amount numeric(15,2) not null default 0,
  rate numeric(7,4) not null default 0,
  commission_amount numeric(15,2) not null default 0,
  calculation_basis text not null default '',
  created_at timestamptz not null default now(),
  constraint internal_commission_run_items_recipient check (recipient_key in ('avit', 'nida', 'adit')),
  constraint internal_commission_run_items_kind check (item_kind in ('base', 'reconciliation')),
  constraint internal_commission_run_items_unique unique (run_id, recipient_key, order_id)
);

create table if not exists public.internal_commission_settlements (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.internal_commission_runs(id) on delete restrict,
  run_item_id uuid not null references public.internal_commission_run_items(id) on delete restrict,
  recipient_key text not null,
  order_id text not null,
  commission_amount numeric(15,2) not null default 0,
  settled_at timestamptz not null default now(),
  settled_by uuid,
  settled_by_name text not null default '',
  constraint internal_commission_settlements_unique_recipient_order unique (recipient_key, order_id)
);

create table if not exists public.internal_commission_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.internal_commission_runs(id) on delete cascade,
  event_type text not null,
  from_status text,
  to_status text,
  actor_id uuid,
  actor_name text not null default '',
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists internal_commission_agreements_effective_idx
  on public.internal_commission_agreements (effective_from desc, effective_to, status);
create index if not exists internal_commission_runs_period_idx
  on public.internal_commission_runs (period_start desc, period_end desc);
create index if not exists internal_commission_items_run_idx
  on public.internal_commission_run_items (run_id, recipient_key, item_kind);
create index if not exists internal_commission_items_order_idx
  on public.internal_commission_run_items (order_id, recipient_key);
create index if not exists internal_commission_events_run_idx
  on public.internal_commission_run_events (run_id, created_at desc);

create or replace function public.fn_internal_commission_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_internal_commission_agreements_updated_at on public.internal_commission_agreements;
create trigger trg_internal_commission_agreements_updated_at
before update on public.internal_commission_agreements
for each row execute function public.fn_internal_commission_set_updated_at();

drop trigger if exists trg_internal_commission_runs_updated_at on public.internal_commission_runs;
create trigger trg_internal_commission_runs_updated_at
before update on public.internal_commission_runs
for each row execute function public.fn_internal_commission_set_updated_at();

create or replace function public.fn_internal_commission_save_draft(
  p_period_start date,
  p_period_end date,
  p_source_snapshot_at timestamptz,
  p_agreement_snapshot jsonb,
  p_metrics jsonb,
  p_items jsonb,
  p_base_total numeric,
  p_reconciliation_total numeric,
  p_notes text,
  p_actor_id uuid,
  p_actor_name text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run_id uuid;
  v_status text;
begin
  select id, status into v_run_id, v_status
  from public.internal_commission_runs
  where period_start = p_period_start and period_end = p_period_end
  for update;

  if v_run_id is not null and v_status in ('locked', 'paid') then
    raise exception 'Periode sudah dikunci dan tidak dapat dihitung ulang.';
  end if;

  insert into public.internal_commission_runs (
    period_start, period_end, status, source_snapshot_at, agreement_snapshot, metrics,
    base_commission_total, reconciliation_total, grand_total, notes,
    calculated_by, calculated_by_name
  ) values (
    p_period_start, p_period_end, 'draft', coalesce(p_source_snapshot_at, now()),
    coalesce(p_agreement_snapshot, '{}'::jsonb), coalesce(p_metrics, '{}'::jsonb),
    greatest(coalesce(p_base_total, 0), 0), greatest(coalesce(p_reconciliation_total, 0), 0),
    greatest(coalesce(p_base_total, 0), 0) + greatest(coalesce(p_reconciliation_total, 0), 0),
    coalesce(p_notes, ''), p_actor_id, coalesce(p_actor_name, '')
  )
  on conflict (period_start, period_end) do update set
    status = 'draft',
    source_snapshot_at = excluded.source_snapshot_at,
    agreement_snapshot = excluded.agreement_snapshot,
    metrics = excluded.metrics,
    base_commission_total = excluded.base_commission_total,
    reconciliation_total = excluded.reconciliation_total,
    grand_total = excluded.grand_total,
    notes = excluded.notes,
    calculated_by = excluded.calculated_by,
    calculated_by_name = excluded.calculated_by_name,
    reviewed_at = null,
    reviewed_by = null,
    reviewed_by_name = ''
  returning id into v_run_id;

  delete from public.internal_commission_run_items where run_id = v_run_id;

  insert into public.internal_commission_run_items (
    run_id, recipient_key, recipient_user_id, recipient_name, order_id, item_kind,
    source_period_start, source_period_end, lead_date, completed_date, advertiser_id,
    order_status, basis_amount, rate, commission_amount, calculation_basis
  )
  select
    v_run_id,
    item->>'recipientKey', item->>'recipientUserId', coalesce(item->>'recipientName', ''),
    item->>'orderId', coalesce(item->>'itemKind', 'base'),
    (item->>'sourcePeriodStart')::date, (item->>'sourcePeriodEnd')::date,
    (item->>'leadDate')::date, nullif(item->>'completedDate', '')::date,
    nullif(item->>'advertiserId', ''), coalesce(item->>'orderStatus', ''),
    greatest(coalesce((item->>'basisAmount')::numeric, 0), 0),
    greatest(coalesce((item->>'rate')::numeric, 0), 0),
    greatest(coalesce((item->>'commissionAmount')::numeric, 0), 0),
    coalesce(item->>'calculationBasis', '')
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) item;

  insert into public.internal_commission_run_events (
    run_id, event_type, from_status, to_status, actor_id, actor_name, note
  ) values (
    v_run_id, 'calculated', v_status, 'draft', p_actor_id, coalesce(p_actor_name, ''),
    'Snapshot perhitungan diperbarui.'
  );

  return v_run_id;
end;
$$;

create or replace function public.fn_internal_commission_transition(
  p_run_id uuid,
  p_action text,
  p_actor_id uuid,
  p_actor_name text,
  p_note text default ''
) returns public.internal_commission_runs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_run public.internal_commission_runs%rowtype;
  v_target text;
  v_conflict text;
  v_from_status text;
begin
  select * into v_run from public.internal_commission_runs where id = p_run_id for update;
  if not found then raise exception 'Snapshot komisi tidak ditemukan.'; end if;
  v_from_status := v_run.status;

  v_target := case
    when p_action = 'review' and v_run.status = 'draft' then 'review'
    when p_action = 'reopen' and v_run.status = 'review' then 'draft'
    when p_action = 'lock' and v_run.status = 'review' then 'locked'
    when p_action = 'paid' and v_run.status = 'locked' then 'paid'
    else null
  end;
  if v_target is null then
    raise exception 'Transisi status % dari % tidak valid.', p_action, v_run.status;
  end if;

  if p_action = 'lock' then
    select string_agg(i.order_id || ':' || i.recipient_key, ', ' order by i.order_id)
      into v_conflict
    from public.internal_commission_run_items i
    join public.internal_commission_settlements s
      on s.order_id = i.order_id and s.recipient_key = i.recipient_key
    where i.run_id = p_run_id and s.run_id <> p_run_id;
    if v_conflict is not null then
      raise exception 'Terdapat komisi yang sudah pernah dikunci: %', v_conflict;
    end if;

    insert into public.internal_commission_settlements (
      run_id, run_item_id, recipient_key, order_id, commission_amount,
      settled_by, settled_by_name
    )
    select p_run_id, i.id, i.recipient_key, i.order_id, i.commission_amount,
      p_actor_id, coalesce(p_actor_name, '')
    from public.internal_commission_run_items i
    where i.run_id = p_run_id and i.commission_amount > 0;
  end if;

  update public.internal_commission_runs set
    status = v_target,
    reviewed_at = case when p_action = 'review' then now() else reviewed_at end,
    reviewed_by = case when p_action = 'review' then p_actor_id else reviewed_by end,
    reviewed_by_name = case when p_action = 'review' then coalesce(p_actor_name, '') else reviewed_by_name end,
    locked_at = case when p_action = 'lock' then now() else locked_at end,
    locked_by = case when p_action = 'lock' then p_actor_id else locked_by end,
    locked_by_name = case when p_action = 'lock' then coalesce(p_actor_name, '') else locked_by_name end,
    paid_at = case when p_action = 'paid' then now() else paid_at end,
    paid_by = case when p_action = 'paid' then p_actor_id else paid_by end,
    paid_by_name = case when p_action = 'paid' then coalesce(p_actor_name, '') else paid_by_name end
  where id = p_run_id returning * into v_run;

  insert into public.internal_commission_run_events (
    run_id, event_type, from_status, to_status, actor_id, actor_name, note
  ) values (
    p_run_id, p_action, v_from_status, v_target, p_actor_id, coalesce(p_actor_name, ''), coalesce(p_note, '')
  );

  return v_run;
end;
$$;

alter table public.internal_commission_agreements enable row level security;
alter table public.internal_commission_runs enable row level security;
alter table public.internal_commission_run_items enable row level security;
alter table public.internal_commission_settlements enable row level security;
alter table public.internal_commission_run_events enable row level security;

revoke all on public.internal_commission_agreements from anon, authenticated;
revoke all on public.internal_commission_runs from anon, authenticated;
revoke all on public.internal_commission_run_items from anon, authenticated;
revoke all on public.internal_commission_settlements from anon, authenticated;
revoke all on public.internal_commission_run_events from anon, authenticated;
revoke execute on function public.fn_internal_commission_save_draft(date,date,timestamptz,jsonb,jsonb,jsonb,numeric,numeric,text,uuid,text) from public, anon, authenticated;
revoke execute on function public.fn_internal_commission_transition(uuid,text,uuid,text,text) from public, anon, authenticated;
grant all on public.internal_commission_agreements to service_role;
grant all on public.internal_commission_runs to service_role;
grant all on public.internal_commission_run_items to service_role;
grant all on public.internal_commission_settlements to service_role;
grant all on public.internal_commission_run_events to service_role;
grant execute on function public.fn_internal_commission_save_draft(date,date,timestamptz,jsonb,jsonb,jsonb,numeric,numeric,text,uuid,text) to service_role;
grant execute on function public.fn_internal_commission_transition(uuid,text,uuid,text,text) to service_role;

notify pgrst, 'reload schema';
