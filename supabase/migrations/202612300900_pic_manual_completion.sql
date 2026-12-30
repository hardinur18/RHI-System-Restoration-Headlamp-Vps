begin;
set local lock_timeout = '3s';

-- Keep the existing BEFORE trigger. The server validates both status permissions,
-- provides the authenticated reviewer, and writes against the reviewed revision.
create or replace function public.rhi_require_pic_review() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  previous text;
  target text;
  review jsonb := new.payload->'qcReview';
  pic_id uuid;
  pic_name text;
  reason text;
begin
  previous := case when old.status='processing' then coalesce(nullif(old.payload->>'technicianStatus',''),nullif(old.photos->>'_status',''),old.status)
                   when old.status='pending' then coalesce(nullif(old.photos->>'_status',''),old.status) else old.status end;
  target := case when new.status='processing' then coalesce(nullif(new.payload->>'technicianStatus',''),nullif(new.photos->>'_status',''),new.status)
                 when new.status='pending' then coalesce(nullif(new.photos->>'_status',''),new.status) else new.status end;
  previous := lower(trim(coalesce(previous,'')));
  if lower(trim(target)) in ('done','completed','selesai') and previous not in ('done','completed','selesai') then
    if current_user in ('authenticated','anon') or tg_op <> 'UPDATE' then
      raise exception 'Hanya PIC yang dapat menyelesaikan pesanan.' using errcode='42501';
    end if;
    select p.id, p.name into pic_id, pic_name from public.profiles p
      where p.id::text = review->>'by' and p.status='active'
        and lower(trim(p.role)) in ('admin pic','admin_pic','admin');
    if pic_id is null then
      raise exception 'PIC aktif diperlukan.' using errcode='42501';
    end if;
    if review->>'decision' = 'manual' then
      reason := trim(review->>'note');
      if current_user <> 'service_role' or new.status is distinct from 'done'
         or previous not in ('pending','waiting','otw','working','processing')
         or review->>'revision' is distinct from old.revision::text
         or jsonb_typeof(review->'note') is distinct from 'string'
         or reason !~ '[^[:space:]]' or length(reason)>500
         or (new.payment_status,new.payment_type,new.payment_method_id,new.payment_validation)
           is distinct from (old.payment_status,old.payment_type,old.payment_method_id,old.payment_validation) then
        raise exception 'Penyelesaian manual PIC tidak valid.' using errcode='42501';
      end if;
      new.finished_at := coalesce(old.finished_at, now());
      -- Record the change in the same transaction, even if the order is later reopened.
      insert into public.audit_logs (user_id,user_name,user_role,action,entity,entity_id,details,metadata)
      values (pic_id,coalesce(pic_name,'Admin PIC'),'Admin PIC','Penyelesaian manual','Pesanan',new.id,
              'Pesanan ' || new.id || ' selesai tanpa QC teknisi. Alasan: ' || reason,
              jsonb_build_object('previousStatus',previous,'newStatus','done','reason',reason,'revision',old.revision));
    elsif previous not in ('qc','teknisi_completed') or review->>'decision' is distinct from 'approved' then
      raise exception 'Selesai hanya melalui QC atau konfirmasi manual PIC.' using errcode='42501';
    end if;
  end if;
  return new;
end $$;
commit;
