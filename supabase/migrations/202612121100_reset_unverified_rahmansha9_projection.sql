begin;

-- The Marketing API does not expose the card payment threshold. Do not keep
-- the Rahmansha 10 value on Rahmansha 9 until the owner verifies account 9's
-- own Billing page.
update public.meta_billing_configs
set
  billing_threshold = 0,
  billing_day = null,
  notes = 'Menunggu verifikasi threshold dan tanggal billing langsung dari halaman Billing Rahmansha 9.'
where ad_account_id = '197294383351924';

notify pgrst, 'reload schema';

commit;
