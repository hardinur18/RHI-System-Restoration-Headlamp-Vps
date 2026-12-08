begin;

alter table public.meta_billing_configs
  add column if not exists billing_day smallint;

alter table public.meta_billing_configs
  drop constraint if exists meta_billing_configs_model_chk;
alter table public.meta_billing_configs
  add constraint meta_billing_configs_model_chk
    check (billing_model in ('spend_cap', 'threshold', 'prepaid_third_party'));

alter table public.meta_billing_configs
  drop constraint if exists meta_billing_configs_day_chk;
alter table public.meta_billing_configs
  add constraint meta_billing_configs_day_chk
    check (billing_day is null or billing_day between 1 and 31);

alter table public.meta_billing_snapshots
  drop constraint if exists meta_billing_snapshots_model_chk;
alter table public.meta_billing_snapshots
  add constraint meta_billing_snapshots_model_chk
    check (billing_model in ('spend_cap', 'threshold', 'prepaid_third_party'));

-- Initial owner-verified values from Meta Billing on 8 Dec 2026.
-- Do not overwrite a later finance configuration.
insert into public.meta_billing_configs (
  ad_account_id,
  ad_account_name,
  business_manager_id,
  business_manager_name,
  billing_model,
  balance_source,
  billing_threshold,
  billing_day,
  tracking_started_at,
  warning_days,
  critical_days,
  notes
) values (
  '1665402543989611',
  'Rahmansha 10',
  '329276652382022',
  'rahmanshafashion',
  'threshold',
  'meta_api',
  5366340,
  31,
  current_date,
  3,
  1,
  'Nilai awal diverifikasi owner dari halaman Billing Meta pada 8 Des 2026.'
)
on conflict (ad_account_id) do nothing;

notify pgrst, 'reload schema';

commit;
