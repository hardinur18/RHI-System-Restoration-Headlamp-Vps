begin;

-- Owner-verified from the Rahmansha 9 Meta Billing page on 12 Dec 2026.
-- The Rp4,829,350 daily spending limit shown by Meta is intentionally not used
-- as the payment threshold.
update public.meta_billing_configs
set
  billing_threshold = 7372872,
  billing_day = 14,
  notes = 'Threshold Rp7.372.872 dan tanggal billing 14 diverifikasi owner dari halaman Billing Rahmansha 9 pada 12 Des 2026.'
where ad_account_id = '197294383351924';

notify pgrst, 'reload schema';

commit;
