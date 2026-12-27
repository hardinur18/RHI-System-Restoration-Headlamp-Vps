-- Synthetic rows only. Requires the isolated RHI UAT fixtures.
begin;
do $$
declare
  sample text := 'uat-follow-' || gen_random_uuid();
  cs uuid;
  pic uuid;
  cycle uuid;
  first_event uuid;
  n int;
begin
  assert current_database() = 'rhi_uat_20261106';
  select id into strict cs from profiles where status='active' and role='CS' limit 1;
  select id into strict pic from profiles where status='active' and role='Admin PIC' limit 1;
  insert into orders(id,cs_id,status) values(sample,cs::text,'reschedule');
  select cycle_id into strict cycle from rhi_followup.cycles where order_id=sample;
  perform set_config('request.jwt.claim.sub',cs::text,true);
  assert exists(select 1 from jsonb_array_elements(rhi_reschedule_queue()) x where x->>'id'=sample);
  assert not exists(select 1 from jsonb_array_elements(rhi_reschedule_queue()) x where x->>'cs_id' is distinct from cs::text);
  begin
    perform rhi_record_reschedule_contact(sample, cycle, null,'callback',now()-interval '1 hour','');
    raise exception 'Past date accepted';
  exception when check_violation then null; end;
  begin
    perform rhi_record_reschedule_contact(sample, cycle, null,'',now()+interval '1 hour','');
    raise exception 'Missing outcome accepted';
  exception when check_violation then null; end;
  first_event := rhi_record_reschedule_contact(sample,cycle,null,'callback',now()+interval '1 day','Test');
  assert rhi_reschedule_history(sample)->0->>'note'='Test';
  assert (select actor_id from rhi_followup.events where id=first_event)=cs;
  begin
    perform rhi_record_reschedule_contact(sample,cycle,null,'callback',now()+interval '1 hour','');
    raise exception 'Stale contact accepted';
  exception when raise_exception then if sqlerrm <> 'RHI_STALE_ORDER' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',(select id::text from profiles where role='CS' and status='active' and id<>cs limit 1),true);
  assert rhi_reschedule_history(sample)='[]'::jsonb;
  begin
    perform rhi_record_reschedule_contact(sample,cycle,first_event,'callback',now()+interval '1 hour','');
    raise exception 'Other CS accepted';
  exception when raise_exception then if sqlerrm <> 'RHI_STALE_ORDER' then raise; end if; end;
  perform set_config('request.jwt.claim.sub',pic::text,true);
  perform rhi_record_reschedule_contact(sample,cycle,first_event,'undecided',now()+interval '1 day','');
  assert jsonb_array_length(rhi_reschedule_history(sample))=2;
  update orders set status='reschedule' where id=sample;
  assert (select cycle_id from rhi_followup.cycles where order_id=sample)=cycle;
  update orders set status='pending' where id=sample;
  assert not exists(select 1 from jsonb_array_elements(rhi_reschedule_queue()) x where x->>'id'=sample);
  update orders set status='reschedule' where id=sample;
  assert exists(select 1 from jsonb_array_elements(rhi_reschedule_queue()) x where x->>'id'=sample
    and x->>'cycle_id' <> cycle::text and x->>'next_at' is null and x->>'started_at' is not null);
  update orders set status='cancelled' where id=sample;
  assert not exists(select 1 from jsonb_array_elements(rhi_reschedule_queue()) x where x->>'id'=sample);
  assert jsonb_array_length(rhi_reschedule_history(sample))=2;
  perform set_config('request.jwt.claim.sub',(select id::text from profiles where role='Teknisi' and status='active' limit 1),true);
  begin
    perform rhi_reschedule_queue();
    raise exception 'Technician accepted';
  exception when insufficient_privilege then null; end;
  assert not has_function_privilege('anon','public.rhi_reschedule_queue()','execute');
  assert not has_schema_privilege('authenticated','rhi_followup','usage');
  raise notice 'Follow-up database checks passed';
end $$;
rollback;
