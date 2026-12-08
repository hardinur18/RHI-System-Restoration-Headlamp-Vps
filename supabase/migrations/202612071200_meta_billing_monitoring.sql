begin;

create table if not exists public.meta_billing_configs (
  id uuid primary key default gen_random_uuid(),
  ad_account_id text not null unique,
  ad_account_name text not null default '',
  business_manager_id text,
  business_manager_name text not null default '',
  billing_model text not null default 'threshold',
  balance_source text not null default 'meta_api',
  billing_threshold numeric(18,2) not null default 0,
  billing_day smallint,
  opening_balance numeric(18,2) not null default 0,
  tracking_started_at date not null default current_date,
  minimum_balance numeric(18,2) not null default 0,
  warning_days numeric(8,2) not null default 3,
  critical_days numeric(8,2) not null default 1,
  enabled boolean not null default true,
  notes text not null default '',
  created_at timestamptz not null default now(),
  created_by text,
  updated_at timestamptz not null default now(),
  updated_by text,
  constraint meta_billing_configs_model_chk
    check (billing_model in ('spend_cap', 'threshold', 'prepaid_third_party')),
  constraint meta_billing_configs_day_chk
    check (billing_day is null or billing_day between 1 and 31),
  constraint meta_billing_configs_source_chk
    check (balance_source in ('meta_api', 'ledger')),
  constraint meta_billing_configs_amounts_chk
    check (
      billing_threshold >= 0 and opening_balance >= 0 and minimum_balance >= 0
      and warning_days >= 0 and critical_days >= 0
    )
);

create table if not exists public.meta_balance_topups (
  id uuid primary key default gen_random_uuid(),
  ad_account_id text not null references public.meta_billing_configs(ad_account_id) on delete cascade,
  topup_date date not null,
  amount numeric(18,2) not null,
  provider text not null default '',
  reference text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  created_by text,
  created_by_name text not null default '',
  constraint meta_balance_topups_amount_chk check (amount > 0)
);

create table if not exists public.meta_billing_snapshots (
  id uuid primary key default gen_random_uuid(),
  ad_account_id text not null,
  ad_account_name text not null default '',
  business_manager_id text,
  business_manager_name text not null default '',
  billing_model text not null,
  currency text not null default 'IDR',
  captured_at timestamptz not null default now(),
  source text not null default 'meta_api',
  api_balance numeric(18,2),
  api_amount_spent numeric(18,2),
  api_spend_cap numeric(18,2),
  spend_last_7_days numeric(18,2) not null default 0,
  average_daily_spend numeric(18,2) not null default 0,
  remaining_amount numeric(18,2),
  estimated_days numeric(12,2),
  health_status text not null default 'unknown',
  error_message text,
  created_at timestamptz not null default now(),
  constraint meta_billing_snapshots_model_chk
    check (billing_model in ('spend_cap', 'threshold', 'prepaid_third_party')),
  constraint meta_billing_snapshots_source_chk
    check (source in ('meta_api', 'ledger', 'hybrid')),
  constraint meta_billing_snapshots_health_chk
    check (health_status in ('safe', 'warning', 'critical', 'unknown', 'unconfigured'))
);

create index if not exists idx_meta_balance_topups_account_date
  on public.meta_balance_topups(ad_account_id, topup_date desc, created_at desc);

create index if not exists idx_meta_billing_snapshots_account_captured
  on public.meta_billing_snapshots(ad_account_id, captured_at desc);

create index if not exists idx_meta_billing_snapshots_health_captured
  on public.meta_billing_snapshots(health_status, captured_at desc);

create or replace function public.fn_meta_billing_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_meta_billing_configs_touch_updated_at
  on public.meta_billing_configs;
create trigger trg_meta_billing_configs_touch_updated_at
before update on public.meta_billing_configs
for each row execute function public.fn_meta_billing_touch_updated_at();

alter table public.meta_billing_configs enable row level security;
alter table public.meta_balance_topups enable row level security;
alter table public.meta_billing_snapshots enable row level security;

drop policy if exists "Service role manages Meta billing configs"
  on public.meta_billing_configs;
create policy "Service role manages Meta billing configs"
  on public.meta_billing_configs for all to service_role
  using (true) with check (true);

drop policy if exists "Service role manages Meta balance topups"
  on public.meta_balance_topups;
create policy "Service role manages Meta balance topups"
  on public.meta_balance_topups for all to service_role
  using (true) with check (true);

drop policy if exists "Service role manages Meta billing snapshots"
  on public.meta_billing_snapshots;
create policy "Service role manages Meta billing snapshots"
  on public.meta_billing_snapshots for all to service_role
  using (true) with check (true);

revoke all on public.meta_billing_configs from anon, authenticated;
revoke all on public.meta_balance_topups from anon, authenticated;
revoke all on public.meta_billing_snapshots from anon, authenticated;

grant select, insert, update, delete on public.meta_billing_configs to service_role;
grant select, insert, update, delete on public.meta_balance_topups to service_role;
grant select, insert, update, delete on public.meta_billing_snapshots to service_role;

notify pgrst, 'reload schema';

commit;
