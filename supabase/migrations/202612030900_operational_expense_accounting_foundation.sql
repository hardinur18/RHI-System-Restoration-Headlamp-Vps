begin;

-- Make every operational expense an accounting-ready posting. Existing rows
-- stay compatible and are backfilled from the active chart-of-accounts bridge.
alter table public.operational_expense_ledger
  add column if not exists finance_category_id text,
  add column if not exists finance_account_id text,
  add column if not exists account_code text not null default '',
  add column if not exists account_name text not null default '',
  add column if not exists account_type text not null default 'expense',
  add column if not exists payment_date date,
  add column if not exists proof_url text not null default '',
  add column if not exists approval_status text not null default 'approved',
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by text,
  add column if not exists approved_by_name text not null default '',
  add column if not exists review_notes text not null default '',
  add column if not exists revision integer not null default 1;

alter table public.operational_expense_ledger
  drop constraint if exists operational_expense_ledger_source_type_chk;

alter table public.operational_expense_ledger
  add constraint operational_expense_ledger_source_type_chk
  check (source_type in (
    'manual',
    'cash_out_forward',
    'recurring',
    'adjustment',
    'import',
    'payroll',
    'internal_commission'
  ));

update public.operational_expense_ledger ledger
set finance_category_id = coalesce(nullif(ledger.finance_category_id, ''), bridge.finance_category_id),
    finance_account_id = coalesce(nullif(ledger.finance_account_id, ''), bridge.finance_account_id),
    account_code = coalesce(nullif(ledger.account_code, ''), bridge.account_code, ''),
    account_name = coalesce(nullif(ledger.account_name, ''), bridge.subcategory, ledger.subcategory, ''),
    account_type = coalesce(nullif(ledger.account_type, ''), bridge.account_type, 'expense'),
    payment_date = coalesce(ledger.payment_date, ledger.expense_date),
    approved_at = coalesce(ledger.approved_at, ledger.created_at),
    approved_by = coalesce(ledger.approved_by, ledger.created_by),
    approved_by_name = coalesce(nullif(ledger.approved_by_name, ''), ledger.created_by_name, 'Migrasi data lama')
from public.operational_expense_categories bridge
where bridge.category = ledger.category
  and bridge.subcategory = ledger.subcategory;

update public.operational_expense_ledger
set payment_date = coalesce(payment_date, expense_date),
    account_name = coalesce(nullif(account_name, ''), subcategory, ''),
    account_type = case when account_type in ('expense', 'cogs') then account_type else 'expense' end,
    approval_status = case
      when status = 'void' then 'void'
      when approval_status in ('draft', 'pending_review', 'approved', 'rejected', 'locked') then approval_status
      else 'approved'
    end;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'operational_expense_ledger_finance_category_fk'
      and conrelid = 'public.operational_expense_ledger'::regclass
  ) then
    alter table public.operational_expense_ledger
      add constraint operational_expense_ledger_finance_category_fk
      foreign key (finance_category_id) references public.finance_categories(id) on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'operational_expense_ledger_finance_account_fk'
      and conrelid = 'public.operational_expense_ledger'::regclass
  ) then
    alter table public.operational_expense_ledger
      add constraint operational_expense_ledger_finance_account_fk
      foreign key (finance_account_id) references public.finance_accounts(id) on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'operational_expense_ledger_account_type_chk'
      and conrelid = 'public.operational_expense_ledger'::regclass
  ) then
    alter table public.operational_expense_ledger
      add constraint operational_expense_ledger_account_type_chk
      check (account_type in ('expense', 'cogs'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'operational_expense_ledger_approval_status_chk'
      and conrelid = 'public.operational_expense_ledger'::regclass
  ) then
    alter table public.operational_expense_ledger
      add constraint operational_expense_ledger_approval_status_chk
      check (approval_status in ('draft', 'pending_review', 'approved', 'rejected', 'locked', 'void'));
  end if;
end $$;

create index if not exists idx_operational_expense_ledger_account_period
  on public.operational_expense_ledger (finance_account_id, period_key, status);

create index if not exists idx_operational_expense_ledger_approval_period
  on public.operational_expense_ledger (approval_status, period_key, status);

create unique index if not exists idx_operational_expense_ledger_internal_commission_source
  on public.operational_expense_ledger (source_ref)
  where source_type = 'internal_commission' and status = 'active' and source_ref <> '';

create table if not exists public.finance_period_closes (
  id uuid primary key default gen_random_uuid(),
  period_key text not null unique,
  status text not null default 'open',
  notes text not null default '',
  reviewed_at timestamptz,
  reviewed_by text,
  reviewed_by_name text not null default '',
  locked_at timestamptz,
  locked_by text,
  locked_by_name text not null default '',
  reopened_at timestamptz,
  reopened_by text,
  reopened_by_name text not null default '',
  reopen_reason text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint finance_period_closes_period_chk check (period_key ~ '^\d{4}-\d{2}$'),
  constraint finance_period_closes_status_chk check (status in ('open', 'review', 'locked'))
);

create table if not exists public.operational_expense_events (
  id uuid primary key default gen_random_uuid(),
  operational_expense_id uuid not null references public.operational_expense_ledger(id) on delete restrict,
  event_type text not null,
  actor_id text,
  actor_name text not null default '',
  reason text not null default '',
  previous_data jsonb,
  next_data jsonb,
  created_at timestamptz not null default now(),
  constraint operational_expense_events_type_chk check (
    event_type in ('created', 'updated', 'submitted', 'approved', 'rejected', 'locked', 'voided', 'adjusted')
  )
);

create index if not exists idx_operational_expense_events_expense_created
  on public.operational_expense_events (operational_expense_id, created_at desc);

create index if not exists idx_finance_period_closes_status_period
  on public.finance_period_closes (status, period_key desc);

insert into public.operational_expense_events (
  operational_expense_id,
  event_type,
  actor_id,
  actor_name,
  reason,
  previous_data,
  next_data,
  created_at
)
select
  ledger.id,
  'created',
  ledger.created_by,
  coalesce(nullif(ledger.created_by_name, ''), 'Migrasi data lama'),
  'Snapshot awal saat fondasi akuntansi diaktifkan.',
  null,
  to_jsonb(ledger),
  ledger.created_at
from public.operational_expense_ledger ledger
where not exists (
  select 1 from public.operational_expense_events event
  where event.operational_expense_id = ledger.id
);

create or replace function public.fn_operational_expense_snapshot_account()
returns trigger as $$
declare
  selected_account record;
begin
  if nullif(new.finance_account_id, '') is not null then
    select
      account.id as account_id,
      account.code as account_code,
      account.name as account_name,
      category.id as category_id,
      category.name as category_name,
      category.type as account_type
    into selected_account
    from public.finance_accounts account
    join public.finance_categories category on category.id = account.category_id
    where account.id = new.finance_account_id
      and account.active = true
      and category.active = true;
  else
    select
      account.id as account_id,
      account.code as account_code,
      account.name as account_name,
      category.id as category_id,
      category.name as category_name,
      category.type as account_type
    into selected_account
    from public.operational_expense_categories bridge
    join public.finance_accounts account on account.id = bridge.finance_account_id
    join public.finance_categories category on category.id = account.category_id
    where bridge.category = new.category
      and bridge.subcategory = new.subcategory
      and bridge.is_active = true
      and account.active = true
      and category.active = true
    order by bridge.sort_order, bridge.id
    limit 1;
  end if;

  if selected_account.account_id is null then
    raise exception 'Kategori % / % belum terhubung ke akun finance aktif', new.category, new.subcategory;
  end if;
  if selected_account.account_type not in ('expense', 'cogs') then
    raise exception 'Akun % bukan akun biaya/HPP', selected_account.account_name;
  end if;

  new.finance_account_id := selected_account.account_id;
  new.finance_category_id := selected_account.category_id;
  new.account_code := selected_account.account_code;
  new.account_name := selected_account.account_name;
  new.account_type := selected_account.account_type;
  new.category := selected_account.category_name;
  new.subcategory := selected_account.account_name;
  new.payment_date := case
    when new.source_type = 'internal_commission' and new.payment_date is null then null
    else coalesce(new.payment_date, new.expense_date)
  end;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_operational_expense_snapshot_account
  on public.operational_expense_ledger;
create trigger trg_operational_expense_snapshot_account
before insert or update of category, subcategory, finance_account_id
on public.operational_expense_ledger
for each row execute function public.fn_operational_expense_snapshot_account();

create or replace function public.fn_operational_expense_guard_period_and_revision()
returns trigger as $$
declare
  target_period text;
begin
  target_period := case when tg_op = 'DELETE' then old.period_key else new.period_key end;
  perform pg_advisory_xact_lock(hashtext('finance-period:' || target_period)::bigint);
  if exists (
    select 1 from public.finance_period_closes
    where period_key = target_period and status = 'locked'
  ) then
    raise exception 'Periode % sudah dikunci. Gunakan adjustment pada periode berjalan.', target_period;
  end if;

  if tg_op = 'UPDATE' then
    new.revision := old.revision + 1;
    if new.status = 'void' then
      new.approval_status := 'void';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_operational_expense_guard_period_and_revision
  on public.operational_expense_ledger;
create trigger trg_operational_expense_guard_period_and_revision
before insert or update or delete on public.operational_expense_ledger
for each row execute function public.fn_operational_expense_guard_period_and_revision();

create or replace function public.fn_operational_expense_record_event()
returns trigger as $$
declare
  next_event text;
  actor text;
  actor_name text;
  reason text;
begin
  if tg_op = 'INSERT' then
    next_event := 'created';
    actor := new.created_by;
    actor_name := new.created_by_name;
    reason := '';
  else
    next_event := case
      when old.status <> 'void' and new.status = 'void' then 'voided'
      when old.approval_status <> 'pending_review' and new.approval_status = 'pending_review' then 'submitted'
      when old.approval_status <> 'approved' and new.approval_status = 'approved' then 'approved'
      when old.approval_status <> 'rejected' and new.approval_status = 'rejected' then 'rejected'
      when old.approval_status <> 'locked' and new.approval_status = 'locked' then 'locked'
      when new.source_type = 'adjustment' then 'adjusted'
      else 'updated'
    end;
    actor := coalesce(new.updated_by, new.voided_by);
    actor_name := new.updated_by_name;
    reason := case
      when new.status = 'void' then new.void_reason
      when old.approval_status is distinct from new.approval_status then new.review_notes
      else ''
    end;
  end if;

  insert into public.operational_expense_events (
    operational_expense_id,
    event_type,
    actor_id,
    actor_name,
    reason,
    previous_data,
    next_data
  ) values (
    new.id,
    next_event,
    actor,
    coalesce(actor_name, ''),
    coalesce(reason, ''),
    case when tg_op = 'UPDATE' then to_jsonb(old) else null end,
    to_jsonb(new)
  );
  return new;
end;
$$ language plpgsql security definer set search_path = public;

drop trigger if exists trg_operational_expense_record_event
  on public.operational_expense_ledger;
create trigger trg_operational_expense_record_event
after insert or update on public.operational_expense_ledger
for each row execute function public.fn_operational_expense_record_event();

create or replace function public.fn_sync_recurring_payment_to_operational_expense()
returns trigger as $$
begin
  if new.operational_expense_id is not null then
    update public.operational_expense_ledger
    set payment_date = new.paid_at,
        proof_url = coalesce(new.proof_url, ''),
        updated_by = new.paid_by,
        updated_by_name = coalesce(new.paid_by_name, '')
    where id = new.operational_expense_id
      and status = 'active';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_sync_recurring_payment_to_operational_expense
  on public.recurring_expense_payments;
create trigger trg_sync_recurring_payment_to_operational_expense
after insert or update of paid_at, proof_url, operational_expense_id
on public.recurring_expense_payments
for each row execute function public.fn_sync_recurring_payment_to_operational_expense();

update public.operational_expense_ledger ledger
set payment_date = payment.paid_at,
    proof_url = coalesce(payment.proof_url, ''),
    updated_by = payment.paid_by,
    updated_by_name = coalesce(payment.paid_by_name, '')
from public.recurring_expense_payments payment
where payment.operational_expense_id = ledger.id
  and ledger.status = 'active'
  and (
    ledger.payment_date is distinct from payment.paid_at
    or ledger.proof_url is distinct from coalesce(payment.proof_url, '')
  );

create or replace function public.fn_post_internal_commission_to_operational_expense()
returns trigger as $$
begin
  if new.status in ('locked', 'paid')
     and old.status not in ('locked', 'paid')
     and coalesce(new.grand_total, 0) > 0 then
    insert into public.operational_expense_ledger (
      expense_date, period_key, branch_id, branch_name, category, subcategory,
      vendor_name, description, amount, currency, payment_source, payment_date,
      source_type, source_ref, notes, status, approval_status, approved_at,
      approved_by, approved_by_name, created_by, created_by_name,
      updated_by, updated_by_name
    ) values (
      new.period_end,
      to_char(new.period_end, 'YYYY-MM'),
      null,
      '',
      'Beban Operasional',
      'Gaji & Komisi',
      'Komisi Internal',
      'Komisi internal periode ' || to_char(new.period_start, 'DD Mon YYYY') || ' - ' || to_char(new.period_end, 'DD Mon YYYY'),
      new.grand_total,
      'IDR',
      '',
      case when new.status = 'paid' then coalesce(new.paid_at::date, current_date) else null end,
      'internal_commission',
      'internal_commission:' || new.id::text,
      'Dibuat otomatis dari snapshot Komisi Internal yang dikunci.',
      'active',
      'approved',
      coalesce(new.locked_at, now()),
      new.locked_by::text,
      coalesce(new.locked_by_name, ''),
      new.locked_by::text,
      coalesce(new.locked_by_name, ''),
      new.locked_by::text,
      coalesce(new.locked_by_name, '')
    )
    on conflict (source_ref)
      where source_type = 'internal_commission' and status = 'active' and source_ref <> ''
      do nothing;
  end if;

  if new.status = 'paid' and old.status = 'locked' then
    update public.operational_expense_ledger
    set payment_date = coalesce(new.paid_at::date, current_date),
        payment_source = case when nullif(payment_source, '') is null then 'Komisi Internal' else payment_source end,
        updated_by = new.paid_by::text,
        updated_by_name = coalesce(new.paid_by_name, '')
    where source_type = 'internal_commission'
      and source_ref = 'internal_commission:' || new.id::text
      and status = 'active';
  end if;
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_post_internal_commission_to_operational_expense
  on public.internal_commission_runs;
create trigger trg_post_internal_commission_to_operational_expense
after update of status on public.internal_commission_runs
for each row execute function public.fn_post_internal_commission_to_operational_expense();

insert into public.operational_expense_ledger (
  expense_date, period_key, category, subcategory, vendor_name, description,
  amount, currency, payment_source, payment_date, source_type, source_ref,
  notes, status, approval_status, approved_at, approved_by, approved_by_name,
  created_by, created_by_name, updated_by, updated_by_name
)
select
  run.period_end,
  to_char(run.period_end, 'YYYY-MM'),
  'Beban Operasional',
  'Gaji & Komisi',
  'Komisi Internal',
  'Komisi internal periode ' || to_char(run.period_start, 'DD Mon YYYY') || ' - ' || to_char(run.period_end, 'DD Mon YYYY'),
  run.grand_total,
  'IDR',
  '',
  case when run.status = 'paid' then run.paid_at::date else null end,
  'internal_commission',
  'internal_commission:' || run.id::text,
  'Backfill otomatis dari snapshot Komisi Internal yang sudah dikunci.',
  'active',
  'approved',
  coalesce(run.locked_at, run.updated_at, now()),
  run.locked_by::text,
  coalesce(run.locked_by_name, ''),
  run.locked_by::text,
  coalesce(run.locked_by_name, ''),
  run.locked_by::text,
  coalesce(run.locked_by_name, '')
from public.internal_commission_runs run
where run.status in ('locked', 'paid')
  and coalesce(run.grand_total, 0) > 0
on conflict (source_ref)
  where source_type = 'internal_commission' and status = 'active' and source_ref <> ''
  do nothing;

update public.operational_expense_ledger ledger
set payment_date = coalesce(run.paid_at::date, ledger.payment_date),
    payment_source = case when nullif(ledger.payment_source, '') is null then 'Komisi Internal' else ledger.payment_source end,
    updated_by = run.paid_by::text,
    updated_by_name = coalesce(run.paid_by_name, '')
from public.internal_commission_runs run
where ledger.source_type = 'internal_commission'
  and ledger.source_ref = 'internal_commission:' || run.id::text
  and ledger.status = 'active'
  and run.status = 'paid';

create or replace function public.fn_reject_operational_expense_event_mutation()
returns trigger as $$
begin
  raise exception 'Riwayat biaya operasional bersifat immutable';
end;
$$ language plpgsql;

drop trigger if exists trg_reject_operational_expense_event_mutation
  on public.operational_expense_events;
create trigger trg_reject_operational_expense_event_mutation
before update or delete on public.operational_expense_events
for each row execute function public.fn_reject_operational_expense_event_mutation();

create or replace function public.review_finance_period(
  p_period_key text,
  p_actor_id text,
  p_actor_name text,
  p_notes text default ''
)
returns public.finance_period_closes
language plpgsql
security definer
set search_path = public
as $$
declare
  period_row public.finance_period_closes;
begin
  if p_period_key !~ '^\d{4}-\d{2}$' then
    raise exception 'Periode tidak valid';
  end if;

  perform pg_advisory_xact_lock(hashtext('finance-period:' || p_period_key)::bigint);

  if exists (
    select 1 from public.finance_period_closes
    where period_key = p_period_key and status = 'locked'
  ) then
    raise exception 'Periode % sudah dikunci. Buka kembali periode sebelum review baru.', p_period_key;
  end if;

  insert into public.finance_period_closes (
    period_key, status, notes, reviewed_at, reviewed_by, reviewed_by_name, updated_at
  ) values (
    p_period_key, 'review', coalesce(p_notes, ''), now(), p_actor_id, coalesce(p_actor_name, ''), now()
  )
  on conflict (period_key) do update
  set status = 'review',
      notes = excluded.notes,
      reviewed_at = excluded.reviewed_at,
      reviewed_by = excluded.reviewed_by,
      reviewed_by_name = excluded.reviewed_by_name,
      updated_at = now()
  returning * into period_row;

  return period_row;
end;
$$;

create or replace function public.lock_finance_period(
  p_period_key text,
  p_actor_id text,
  p_actor_name text,
  p_notes text default ''
)
returns public.finance_period_closes
language plpgsql
security definer
set search_path = public
as $$
declare
  blocked_count integer;
  period_row public.finance_period_closes;
begin
  if p_period_key !~ '^\d{4}-\d{2}$' then
    raise exception 'Periode tidak valid';
  end if;

  perform pg_advisory_xact_lock(hashtext('finance-period:' || p_period_key)::bigint);

  if not exists (
    select 1 from public.finance_period_closes
    where period_key = p_period_key and status = 'review'
  ) then
    raise exception 'Periode % harus masuk tahap review sebelum dikunci', p_period_key;
  end if;

  select count(*) into blocked_count
  from public.operational_expense_ledger
  where period_key = p_period_key
    and status = 'active'
    and (
      approval_status not in ('approved', 'locked')
      or nullif(finance_account_id, '') is null
      or nullif(account_code, '') is null
    );

  if blocked_count > 0 then
    raise exception 'Masih ada % transaksi yang belum disetujui atau belum terpetakan ke akun finance', blocked_count;
  end if;

  update public.operational_expense_ledger
  set approval_status = 'locked',
      updated_by = p_actor_id,
      updated_by_name = coalesce(p_actor_name, '')
  where period_key = p_period_key
    and status = 'active'
    and approval_status = 'approved';

  insert into public.finance_period_closes (
    period_key,
    status,
    notes,
    locked_at,
    locked_by,
    locked_by_name,
    updated_at
  ) values (
    p_period_key,
    'locked',
    coalesce(p_notes, ''),
    now(),
    p_actor_id,
    coalesce(p_actor_name, ''),
    now()
  )
  on conflict (period_key) do update
  set status = 'locked',
      notes = excluded.notes,
      locked_at = excluded.locked_at,
      locked_by = excluded.locked_by,
      locked_by_name = excluded.locked_by_name,
      updated_at = now()
  returning * into period_row;

  return period_row;
end;
$$;

create or replace function public.reopen_finance_period(
  p_period_key text,
  p_actor_id text,
  p_actor_name text,
  p_reason text
)
returns public.finance_period_closes
language plpgsql
security definer
set search_path = public
as $$
declare
  period_row public.finance_period_closes;
begin
  if p_period_key !~ '^\d{4}-\d{2}$' then
    raise exception 'Periode tidak valid';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Alasan membuka periode wajib diisi';
  end if;

  perform pg_advisory_xact_lock(hashtext('finance-period:' || p_period_key)::bigint);

  update public.finance_period_closes
  set status = 'open',
      reopened_at = now(),
      reopened_by = p_actor_id,
      reopened_by_name = coalesce(p_actor_name, ''),
      reopen_reason = trim(p_reason),
      updated_at = now()
  where period_key = p_period_key
  returning * into period_row;

  if period_row.id is null then
    raise exception 'Periode % belum pernah dikunci', p_period_key;
  end if;

  update public.operational_expense_ledger
  set approval_status = 'approved',
      updated_by = p_actor_id,
      updated_by_name = coalesce(p_actor_name, '')
  where period_key = p_period_key
    and status = 'active'
    and approval_status = 'locked';

  return period_row;
end;
$$;

alter table public.finance_period_closes enable row level security;
alter table public.operational_expense_events enable row level security;

drop policy if exists "Service role manages finance period closes" on public.finance_period_closes;
create policy "Service role manages finance period closes"
  on public.finance_period_closes for all to service_role
  using (true) with check (true);

drop policy if exists "Service role manages operational expense events" on public.operational_expense_events;
create policy "Service role manages operational expense events"
  on public.operational_expense_events for all to service_role
  using (true) with check (true);

grant select, insert, update, delete on public.finance_period_closes to service_role;
grant select, insert on public.operational_expense_events to service_role;
revoke all on function public.lock_finance_period(text, text, text, text) from public, anon, authenticated;
revoke all on function public.reopen_finance_period(text, text, text, text) from public, anon, authenticated;
revoke all on function public.review_finance_period(text, text, text, text) from public, anon, authenticated;
grant execute on function public.lock_finance_period(text, text, text, text) to service_role;
grant execute on function public.reopen_finance_period(text, text, text, text) to service_role;
grant execute on function public.review_finance_period(text, text, text, text) to service_role;

notify pgrst, 'reload schema';

commit;
