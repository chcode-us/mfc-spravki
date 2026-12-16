-- Real database authorization checks; every temporary factor/session and write is rolled back.
begin;
do $$
declare staff_id uuid; sid uuid := gen_random_uuid(); factor_id uuid := gen_random_uuid();
begin
  select id into staff_id from mfc_private.staff where role='operator' and not blocked limit 1;
  if staff_id is null then raise exception 'test profile unavailable'; end if;
  insert into auth.sessions(id,user_id,created_at,updated_at) values(sid,staff_id,now(),now());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff_id,'session_id',sid,'role','authenticated','aal','aal1')::text,true);
  perform public.mfc_read(); -- A user who has not opted in can still work at AAL1.
  insert into auth.mfa_factors(id,user_id,friendly_name,factor_type,status,secret,created_at,updated_at)
    values(factor_id,staff_id,'Rollback-only MFA test','totp','unverified','artificial-test-only',now(),now());
  perform public.mfc_read(); -- Merely opening/cancelling enrollment must not enable MFA.
  update auth.mfa_factors set status='verified' where id=factor_id;
  begin perform public.mfc_read(); raise exception 'AAL1 read was allowed';
    exception when others then if sqlerrm<>'MFC_MFA_REQUIRED' then raise; end if; end;
  begin perform public.mfc_personal('compact','true'::jsonb,null); raise exception 'AAL1 write was allowed';
    exception when others then if sqlerrm<>'MFC_MFA_REQUIRED' then raise; end if; end;
  begin perform public.mfc_reserve_number('invalid-test-template',current_date,gen_random_uuid()); raise exception 'AAL1 reservation was allowed';
    exception when others then if sqlerrm<>'MFC_MFA_REQUIRED' then raise; end if; end;
  begin perform public.mfc_document('prepare-print','{}'::jsonb); raise exception 'AAL1 print operation was allowed';
    exception when others then if sqlerrm<>'MFC_MFA_REQUIRED' then raise; end if; end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff_id,'session_id',sid,'role','authenticated','aal','aal2')::text,true);
  perform public.mfc_read();
  delete from mfc_private.personal where owner=staff_id and item='compact';
  if not public.mfc_personal('compact','true'::jsonb,null) then raise exception 'AAL2 personal write denied'; end if;
  update mfc_private.staff set blocked=true where id=staff_id;
  begin perform public.mfc_read(); raise exception 'blocked AAL2 user was allowed';
    exception when others then if sqlerrm<>'MFC_DENIED' then raise; end if; end;
  update mfc_private.staff set blocked=false where id=staff_id;
  delete from auth.mfa_factors where id=factor_id;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',staff_id,'session_id',sid,'role','authenticated','aal','aal1')::text,true);
  perform public.mfc_read(); -- Opting out restores ordinary login.
  delete from auth.sessions where id=sid;
  begin perform public.mfc_read(); raise exception 'revoked session was allowed';
    exception when others then if sqlerrm<>'MFC_DENIED' then raise; end if; end;
  if has_function_privilege('anon','mfc_private.actor()','EXECUTE')
    or has_function_privilege('authenticated','mfc_private.actor()','EXECUTE') then raise exception 'actor exposed'; end if;
end $$;
rollback;
select 'optional MFA, AAL1 read/write/print denial, AAL2 access, blocked users, revoked sessions: passed; fixtures rolled back' as result;
