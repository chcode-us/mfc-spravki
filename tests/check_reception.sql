-- Run during the archive-only rollout. The flag change and all fixtures roll back.
begin;
do $$
declare
  reg uuid:=gen_random_uuid(); employee uuid:=gen_random_uuid(); second_employee uuid:=gen_random_uuid();
  who uuid; request uuid:=gen_random_uuid(); ticket jsonb; second_ticket jsonb; result jsonb;
begin
  if not public.mfc_service_mode() or exists(select from mfc_private.tickets where status in ('waiting','called')) then
    raise exception 'Run on an isolated database or during maintenance with an empty queue';
  end if;
  foreach who in array array[reg,employee,second_employee] loop
    insert into auth.users(id,email,aud,role) values(who,'test-'||who||'@staff.example.com','authenticated','authenticated');
    insert into auth.sessions(id,user_id,created_at,updated_at) values(who,who,now(),now());
    insert into mfc_private.staff(id,login,name,role,desk,job) values(who,'qa_'||replace(who::text,'-',''),'Тест',case when who=reg then 'registrar' else 'operator' end,'08','Тест');
  end loop;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',reg,'session_id',reg)::text,true);
  result:=public.mfc_read();
  if result->'records'<>'[]'::jsonb or jsonb_array_length(result->'users')<>1 then raise exception 'Registrar archive access'; end if;
  begin perform public.mfc_queue('issue'); raise exception 'Maintenance not enforced';
  exception when others then if sqlerrm<>'MFC_MAINTENANCE' then raise; end if; end;
  update mfc_private.settings set archive_only=false where singleton;
  begin perform public.mfc_document('printed','{}'); raise exception 'Registrar can print archive';
  exception when others then if sqlerrm<>'MFC_DENIED' then raise; end if; end;
  ticket:=public.mfc_queue('issue',jsonb_build_object('purpose','Первичная проверка','request',request));
  result:=public.mfc_queue('issue',jsonb_build_object('purpose','Первичная проверка','request',request));
  if result<>ticket then raise exception 'Duplicate after retry'; end if;
  second_ticket:=public.mfc_queue('issue',jsonb_build_object('purpose','Сверка оригиналов','request',gen_random_uuid()));
  result:=public.mfc_queue('issue',jsonb_build_object('purpose','Повторная проверка','request',gen_random_uuid()));
  result:=public.mfc_queue('cancel',result);
  if result->>'status'<>'cancelled' then raise exception 'Cancel failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'session_id',employee)::text,true);
  begin perform public.mfc_queue('issue','{}'); raise exception 'Operator can issue tickets';
  exception when others then if sqlerrm<>'MFC_DENIED' then raise; end if; end;
  result:=public.mfc_queue('call');
  if result->>'id'<>ticket->>'id' or result->>'desk'<>'08' or result<>public.mfc_queue('call') then raise exception 'Call order or retry failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',second_employee,'session_id',second_employee)::text,true);
  result:=public.mfc_queue('call');
  if result->>'id'<>second_ticket->>'id' then raise exception 'Two desks got one ticket'; end if;
  begin perform public.mfc_queue('accepted',ticket); raise exception 'Cross-desk completion allowed';
  exception when others then if sqlerrm<>'MFC_CONFLICT' then raise; end if; end;
  result:=public.mfc_queue('correction',second_ticket);
  if result->>'status'<>'correction' then raise exception 'Correction failed'; end if;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',employee,'session_id',employee)::text,true);
  result:=public.mfc_queue('accepted',ticket);
  if result->>'status'<>'accepted' or result<>public.mfc_queue('accepted',ticket) then raise exception 'Completion failed'; end if;
  if has_function_privilege('anon','public.mfc_queue(text,jsonb)','execute') then raise exception 'Anonymous queue access'; end if;
end $$;
rollback;
select 'queue, roles, maintenance, two desks, retries, outcomes: passed' as result;
