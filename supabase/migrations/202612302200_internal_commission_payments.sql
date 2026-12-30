-- Append-only owner receipts. Settlements are recognition of entitlement, NOT cash receipts.
begin;
set local lock_timeout = '4s';
create table public.internal_commission_payments (
  id uuid primary key,
  run_id uuid not null references public.internal_commission_runs(id) on delete restrict,
  recipient_key text not null check (recipient_key in ('avit','nida','adit')),
  recipient_user_id text not null,
  recipient_name text not null,
  amount numeric(15,2) not null check (amount > 0),
  paid_on date not null,
  account_id text not null,
  account_label text not null,
  note text not null default '' check (length(note)<=500),
  proof text check (length(proof)<=2097200 and proof ~ '^data:image/(png|jpeg);base64,'),
  has_proof boolean generated always as (proof is not null) stored,
  actor_id uuid not null,
  actor_name text not null,
  created_at timestamptz not null default now()
);
create index commission_payments_run_recipient on public.internal_commission_payments
  (run_id, recipient_key, recipient_user_id, created_at desc);
alter table public.internal_commission_payments enable row level security;
revoke all on public.internal_commission_payments from public, anon, authenticated, service_role;
grant select on public.internal_commission_payments to service_role;

-- Keep the existing expense trigger: one accrual at lock and one payment date on full settlement.
-- Older clients cannot mark an entire period paid without the individual receipts.
create function public.check_internal_commission_close() returns trigger
language plpgsql set search_path = '' as $$
declare
  last_payment date;
  paid numeric;
  recon jsonb;
  recognized numeric;
begin
  if old.status in ('locked','paid') and new.status is distinct from old.status
     and not (old.status='locked' and new.status='paid') then
    raise exception 'Periode ini sudah final.';
  end if;
  if new.status='locked' and old.status='review' then
    -- Serialize recognition across periods to stop two pending drafts claiming the same delta.
    perform pg_advisory_xact_lock(8542639);
    for recon in select value from jsonb_array_elements(coalesce(new.metrics->'reconciliationGroups','[]')) loop
      if recon->>'decision'='include' then
        select coalesce(sum(i.commission_amount),0) into recognized
        from public.internal_commission_run_items i join public.internal_commission_runs r on i.run_id=r.id
        where i.source_period_start=(recon->>'sourcePeriodStart')::date and r.status in ('locked','paid');
        if recognized is distinct from (recon#>>'{locked,totalCommission}')::numeric then
          raise exception 'Selisih periode lama sudah berubah. Perbarui draft.';
        end if;
      end if;
    end loop;
  end if;
  if new.status='paid' and old.status='locked' then
    select sum(amount), max(paid_on) into paid,last_payment
      from public.internal_commission_payments where run_id=old.id;
    if paid is distinct from old.grand_total or last_payment is null then
      raise exception 'Pembayaran per penerima belum lengkap.';
    end if;
    -- The expense integration reads paid_at::date. The event keeps the actual audit timestamp.
    new.paid_at := (last_payment + time '12:00') at time zone 'Asia/Jakarta';
  end if;
  return new;
end $$;
create trigger check_commission_close before update of status on public.internal_commission_runs
  for each row execute function public.check_internal_commission_close();

create function public.record_internal_commission_payment(
  p_run_id uuid, p_request_id uuid, p_key text, p_user text, p_amount numeric,
  p_expected_paid numeric, p_date date, p_account text, p_note text, p_proof text,
  p_actor uuid, p_actor_name text
) returns uuid language plpgsql security definer
set search_path = '' set timezone = 'Asia/Jakarta' as $$
declare
  r public.internal_commission_runs%rowtype;
  prior public.internal_commission_payments%rowtype;
  entitlement numeric;
  paid numeric;
  total numeric;
  recipient text;
  bank text;
begin
  select * into r from public.internal_commission_runs where id=p_run_id for update;
  if not found then raise exception 'Periode tidak ditemukan.'; end if;
  select * into prior from public.internal_commission_payments where id=p_request_id;
  if found then
    if (prior.run_id,prior.recipient_key,prior.recipient_user_id,prior.amount,prior.paid_on,
        prior.account_id,prior.note,prior.proof,prior.actor_id)
      is distinct from (p_run_id,p_key,p_user,p_amount,p_date,p_account,p_note,p_proof,p_actor)
      then raise exception 'Referensi pembayaran sudah dipakai. Muat ulang riwayat.'; end if;
    return prior.id;
  end if;
  if r.status <> 'locked' then raise exception 'Pilih periode terkunci yang belum lunas.'; end if;
  if p_date is null or p_date > current_date or p_date < r.period_start then
    raise exception 'Periksa tanggal pembayaran.'; end if;
  if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) then
    raise exception 'Nominal pembayaran tidak valid.'; end if;
  select sum(commission_amount),max(recipient_name) into entitlement,recipient
    from public.internal_commission_run_items
    where run_id=r.id and recipient_key=p_key and recipient_user_id=p_user;
  select coalesce(sum(amount),0) into paid from public.internal_commission_payments
    where run_id=r.id and recipient_key=p_key and recipient_user_id=p_user;
  if paid is distinct from p_expected_paid then raise exception 'Pembayaran berubah. Perbarui riwayat.'; end if;
  if entitlement is null or paid+p_amount > entitlement then
    raise exception 'Nominal melebihi sisa hak penerima.'; end if;
  if (select sum(commission_amount) from public.internal_commission_run_items where run_id=r.id)
      is distinct from r.grand_total then raise exception 'Total hak tidak cocok dengan rincian.'; end if;
  select concat_ws(' ',bank_name, '••••'||right(account_number,4)) into bank
    from public.payment_methods where id=p_account and status='active' and coalesce(account_type,'bank')='bank';
  if not found then raise exception 'Rekening sumber tidak aktif.'; end if;
  insert into public.internal_commission_payments
    (id,run_id,recipient_key,recipient_user_id,recipient_name,amount,paid_on,account_id,
     account_label,note,proof,actor_id,actor_name)
    values (p_request_id,r.id,p_key,p_user,recipient,p_amount,p_date,p_account,bank,p_note,p_proof,p_actor,p_actor_name);
  insert into public.internal_commission_run_events
    (run_id,event_type,from_status,to_status,actor_id,actor_name,note)
    values (r.id,'payment','locked','locked',p_actor,p_actor_name,p_request_id::text);
  select sum(amount) into total from public.internal_commission_payments where run_id=r.id;
  if total=r.grand_total then
    perform public.fn_internal_commission_transition(r.id,'paid',p_actor,p_actor_name,'Seluruh penerima lunas');
  end if;
  return p_request_id;
end $$;
revoke execute on function public.record_internal_commission_payment(uuid,uuid,text,text,numeric,numeric,date,text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.record_internal_commission_payment(uuid,uuid,text,text,numeric,numeric,date,text,text,text,uuid,text) to service_role;
-- A review or lock must refer to the exact snapshot displayed to the owner.
create function public.transition_commission_snapshot(
  p_run_id uuid, p_updated_at timestamptz, p_action text, p_actor_id uuid, p_actor_name text
) returns public.internal_commission_runs language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.internal_commission_runs where id=p_run_id and updated_at=p_updated_at for update;
  if not found or p_action not in ('review','lock','reopen') then
    raise exception 'Periode berubah. Muat ulang rekap.';
  end if;
  return public.fn_internal_commission_transition(p_run_id,p_action,p_actor_id,p_actor_name,'');
end $$;
revoke execute on function public.transition_commission_snapshot(uuid,timestamptz,text,uuid,text) from public,anon,authenticated;
grant execute on function public.transition_commission_snapshot(uuid,timestamptz,text,uuid,text) to service_role;
notify pgrst, 'reload schema';
commit;
