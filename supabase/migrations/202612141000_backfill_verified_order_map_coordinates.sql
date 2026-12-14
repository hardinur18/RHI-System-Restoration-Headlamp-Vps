-- Repair the known Google Maps viewport coordinate that was incorrectly
-- persisted as a customer pin. Every replacement below was verified against
-- the exact place represented by the unchanged Maps share URL.
--
-- The URL and old coordinate guards make this migration a no-op when an admin
-- has already corrected or replaced a location.
alter table public.orders
  add column if not exists maps_coordinate_confidence text,
  add column if not exists maps_coordinate_source text,
  add column if not exists maps_coordinate_verified_url text,
  add column if not exists maps_coordinate_verified_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_maps_coordinate_confidence_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_maps_coordinate_confidence_check
      check (maps_coordinate_confidence is null or maps_coordinate_confidence in ('exact', 'unverified'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'orders_maps_coordinate_source_check'
      and conrelid = 'public.orders'::regclass
  ) then
    alter table public.orders
      add constraint orders_maps_coordinate_source_check
      check (
        maps_coordinate_source is null or
        maps_coordinate_source in ('direct_url', 'redirect_url', 'google_places', 'verified_backfill', 'unresolved')
      );
  end if;
end
$$;

with verified_coordinates(id, maps_url, lat, lng) as (
  values
    ('OP-7H0AE', 'https://maps.app.goo.gl/QhknZ6qq5H1yS2jq5?g_st=ic', -6.1571719::double precision, 106.558925::double precision),
    ('OP-PIFJE', 'https://maps.app.goo.gl/YaxRWvSpmNcwc5sT6', -6.9515996, 107.624092),
    ('OP-B1706', 'https://maps.app.goo.gl/WHX7T52uC2o8zrRF9', -6.3651647, 106.9117442),
    ('OP-B7T4O', 'https://maps.app.goo.gl/hudhXbitAe24DNUN6', -6.2854573, 106.842087),
    ('OP-HSLGU', 'https://maps.app.goo.gl/zYR7gExnnWokcnZB6', -6.5559965, 106.7775702),
    ('OP-BD171', 'https://maps.app.goo.gl/RQDnjUPZQHiis3QF6?g_st=ac', -6.9191905, 107.7354426),
    ('OP-QJBAJ', 'https://maps.app.goo.gl/G7qCMPqfgUBc12u97?g_st=ac', -6.3174531, 106.8958557),
    ('OP-1H4CY', 'https://maps.app.goo.gl/kKZjPCgFt7M81tPAA?g_st=ac', -7.0568361, 107.7509563),
    ('OP-7X05Y', 'https://maps.app.goo.gl/yb7NSyqUTZGhAHj5A?g_st=ac', -6.8994666, 107.6525384),
    ('OP-AUEIX', 'https://maps.app.goo.gl/b5EKHNaqwGeqYNr66?g_st=ac', -6.285683, 106.4764118),
    ('OP-TPEWV', 'https://maps.app.goo.gl/X1JNfAkCQCsMrTtt8', -6.1721641, 106.8233829),
    ('OP-062E5', 'https://maps.app.goo.gl/MK5SyFTMSmqLhpvz9?g_st=ic', -6.1105539, 106.911073),
    ('OP-JY5NI', 'https://maps.app.goo.gl/5gwytCwK3KQmbfc56?g_st=ic', -6.3351518, 107.0158944),
    ('OP-R3FMG', 'https://maps.app.goo.gl/FYmhZ7bKMH3a94kG8?g_st=iw', -6.3825903, 106.9156542),
    ('OP-RJT6E', 'https://maps.app.goo.gl/gRq3sK2pVgrkdjkA8?g_st=ic', -6.4017355, 106.7091893),
    ('OP-U1S8I', 'https://maps.app.goo.gl/S5Tu3YYR9AZrJDEq9?g_st=ic', -6.2155532, 107.0254664),
    ('OP-Q3AY0', 'https://maps.app.goo.gl/vX7L3cF8oREeZTw36?g_st=aw', -6.3445392, 106.55135)
)
update public.orders as orders
set lat = verified.lat,
    lng = verified.lng,
    maps_coordinate_confidence = 'exact',
    maps_coordinate_source = 'verified_backfill',
    maps_coordinate_verified_url = verified.maps_url,
    maps_coordinate_verified_at = now()
from verified_coordinates as verified
where orders.id = verified.id
  and orders.maps_url = verified.maps_url
  and orders.lat between -5.778 and -5.777
  and orders.lng between 106.677 and 106.679;
