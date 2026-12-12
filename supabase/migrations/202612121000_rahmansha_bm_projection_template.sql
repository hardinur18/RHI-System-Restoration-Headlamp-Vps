begin;

-- Owner decision on 12 Dec 2026: threshold accounts inside the real
-- `rahmanshafashion` Business Manager use the same local projection template.
-- Live bill and account health still come from Meta; these values only supply
-- the payment-threshold and billing-date projection that Meta does not expose.
insert into public.meta_billing_configs (
  ad_account_id,
  ad_account_name,
  business_manager_id,
  business_manager_name,
  billing_model,
  balance_source,
  billing_threshold,
  billing_day,
  opening_balance,
  tracking_started_at,
  minimum_balance,
  warning_days,
  critical_days,
  enabled,
  notes
)
select
  '197294383351924',
  'Rahmansha 9',
  '329276652382022',
  'rahmanshafashion',
  'threshold',
  'meta_api',
  source.billing_threshold,
  source.billing_day,
  0,
  current_date,
  source.minimum_balance,
  source.warning_days,
  source.critical_days,
  true,
  'Proyeksi mengikuti template BM rahmanshafashion; saldo/tagihan tetap realtime dari Meta.'
from public.meta_billing_configs source
where source.ad_account_id = '1665402543989611'
on conflict (ad_account_id) do update set
  ad_account_name = excluded.ad_account_name,
  business_manager_id = excluded.business_manager_id,
  business_manager_name = excluded.business_manager_name,
  billing_model = excluded.billing_model,
  balance_source = excluded.balance_source,
  billing_threshold = excluded.billing_threshold,
  billing_day = excluded.billing_day,
  minimum_balance = excluded.minimum_balance,
  warning_days = excluded.warning_days,
  critical_days = excluded.critical_days,
  enabled = true,
  notes = excluded.notes;

notify pgrst, 'reload schema';

commit;
