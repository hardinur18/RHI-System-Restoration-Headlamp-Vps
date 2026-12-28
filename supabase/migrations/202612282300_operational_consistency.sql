begin;
-- Increment on every writer, including older clients and administrative changes.
alter table public.orders add column if not exists revision bigint not null default 0;
create or replace function public.rhi_order_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  return new;
end $$;
drop trigger if exists rhi_order_revision on public.orders;
create trigger rhi_order_revision before update on public.orders
for each row execute function public.rhi_order_revision();

-- Only the authenticated application backend calls this transaction. Lead and
-- booking locks also serialize cancellation against a concurrent edit.
create or replace function public.rhi_save_booking(
  p_booking jsonb, p_previous timestamptz, p_lead jsonb, p_actor text, p_role text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  l public.leads;
  b public.prospect_bookings;
  old_booking public.prospect_bookings;
begin
  select * into l from public.leads where id = p_booking->>'lead_id' for update;
  if not found or l.status = 'Closing' or l.status is distinct from p_lead->>'status'
    or coalesce(l.name,'') <> coalesce(p_lead->>'name','')
    or coalesce(l.phone,'') <> coalesce(p_lead->>'phone','')
    or l.cs_id::text is distinct from nullif(p_lead->>'cs_id','') then
    raise exception 'Prospek berubah. Buka kembali data terbaru.' using errcode='40001';
  end if;
  if p_actor is null or p_role is null or not (
    p_role in ('Owner','Super Admin','Admin PIC') or
    (p_role='CS' and l.cs_id::text is not distinct from p_actor) or
    (p_role='Advertiser' and (l.advertiser_id::text is not distinct from p_actor or exists (
      select 1 from public.profiles as profile where profile.id::text=l.cs_id::text
        and (to_jsonb(profile)->>'parent_user_id')=p_actor
    )))
  ) then raise insufficient_privilege; end if;

  if p_previous is not null then
    select * into old_booking from public.prospect_bookings
      where id=p_booking->>'id' and lead_id=l.id and order_id is null for update;
    if not found or old_booking.updated_at is distinct from p_previous then
      raise exception 'Booking berubah. Buka kembali jadwal.' using errcode='40001';
    end if;
  end if;
  if p_previous is null and exists (
    select 1 from public.prospect_bookings where lead_id=l.id and order_id is null
      and status <> 'cancelled'
  ) then
    raise exception 'Booking aktif sudah ada. Muat ulang jadwal.' using errcode='40001';
  end if;
  b := jsonb_populate_record(old_booking,p_booking);
  b.cs_id := l.cs_id;
  if b.status is null or b.order_id is not null or nullif(trim(b.customer_name),'') is null
    or nullif(trim(b.customer_phone),'') is null or (p_previous is null and b.status='cancelled') then
    raise exception 'Data booking tidak valid.' using errcode='22023';
  end if;
  if b.status <> 'cancelled' then
    update public.leads set name=trim(b.customer_name),phone=trim(b.customer_phone),status='Booking'
      where id=l.id returning * into l;
  end if;
  if p_previous is null then
    insert into public.prospect_bookings(id,lead_id,customer_name,customer_phone,schedule_date,
      schedule_time,branch_id,area_id,address,maps_url,notes,status,cs_id,advertiser_id,
      technician_id,vehicle_id,platform_id,sub_channel_id,service_id)
    values (b.id,l.id,b.customer_name,b.customer_phone,b.schedule_date,b.schedule_time,
      b.branch_id,b.area_id,b.address,b.maps_url,b.notes,b.status,b.cs_id,b.advertiser_id,
      b.technician_id,b.vehicle_id,b.platform_id,b.sub_channel_id,b.service_id) returning * into b;
  elsif b.status='cancelled' then
    update public.prospect_bookings set status='cancelled', updated_at=clock_timestamp()
      where id=b.id returning * into b;
    if l.status='Booking' and not exists (
      select 1 from public.prospect_bookings where lead_id=l.id and order_id is null
        and status <> 'cancelled'
    ) then
      update public.leads set status='Pending' where id=l.id returning * into l;
    end if;
  else
    update public.prospect_bookings set customer_name=b.customer_name,customer_phone=b.customer_phone,
      schedule_date=b.schedule_date,schedule_time=b.schedule_time,branch_id=b.branch_id,
      area_id=b.area_id,address=b.address,maps_url=b.maps_url,notes=b.notes,status=b.status,
      cs_id=b.cs_id,advertiser_id=b.advertiser_id,technician_id=b.technician_id,vehicle_id=b.vehicle_id,
      platform_id=b.platform_id,sub_channel_id=b.sub_channel_id,service_id=b.service_id,updated_at=clock_timestamp()
      where id=b.id returning * into b;
  end if;
  return jsonb_build_object('lead',jsonb_build_object('id',l.id,'name',l.name,'phone',l.phone,'status',l.status),'booking',to_jsonb(b));
end $$;
revoke execute on function public.rhi_save_booking(jsonb,timestamptz,jsonb,text,text) from public, anon, authenticated;
grant execute on function public.rhi_save_booking(jsonb,timestamptz,jsonb,text,text) to service_role;
commit;
