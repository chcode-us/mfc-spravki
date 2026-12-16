-- Run against the project using an administrative SQL connection.
-- All fixtures, Auth sessions and writes are rolled back, including successful checks.
begin;
update mfc_private.settings set archive_only=false where singleton;
do $$
declare operator_id uuid; admin_id uuid; operator_session uuid:=gen_random_uuid(); admin_session uuid:=gen_random_uuid();
 request_id uuid:=gen_random_uuid(); imported_user uuid:=gen_random_uuid(); n text; n2 text; r jsonb; t jsonb; result jsonb; snap jsonb; mapping jsonb;
begin
 operator_id:=gen_random_uuid(); admin_id:=gen_random_uuid();
 insert into auth.users(id,email,aud,role)
 select id,'regression-'||id||'@staff.example.com','authenticated','authenticated' from unnest(array[operator_id,admin_id]) ids(id);
 insert into mfc_private.staff(id,login,name,role,job)
 select id,'qa_'||replace(id::text,'-',''),'Тест',case when id=admin_id then 'admin' else 'operator' end,'Тест'
 from unnest(array[operator_id,admin_id]) ids(id);
 insert into auth.sessions(id,user_id,created_at,updated_at) values(operator_session,operator_id,now(),now()),(admin_session,admin_id,now(),now());
 perform set_config('request.jwt.claims',jsonb_build_object('sub',operator_id,'session_id',operator_session,'role','authenticated')::text,true);
 t:=jsonb_build_object('id','regression-test','num','МФЦ-TEST','code','TEST','group','Общие','title','Проверка','body','Выдана {Заявитель}','fields','[]'::jsonb);
 update mfc_private.settings set templates=templates||jsonb_build_array(t) where singleton;
 n:=public.mfc_reserve_number('regression-test',current_date,request_id);
 n2:=public.mfc_reserve_number('regression-test',current_date,request_id);
 if n is distinct from n2 then raise exception 'reservation is not stable'; end if;
 result:=public.mfc_write('issue',jsonb_build_object('request',request_id,'templateId','regression-test','template',t,'applicant','ТЕСТОВЫЙ ЗАЯВИТЕЛЬ','date',current_date,'values','[]'::jsonb,'signature','paper'));
 if result->>'id' is distinct from n then raise exception 'issued number differs from preview'; end if;
 result:=public.mfc_write('issue',jsonb_build_object('request',request_id));
 if result->>'id' is distinct from n then raise exception 'issue retry is not idempotent'; end if;
 if public.mfc_reserve_number('regression-test',current_date,request_id) is distinct from n then raise exception 'reservation changes after retry'; end if;
 perform public.mfc_document('prepare-print',jsonb_build_object('id',n,'mode','half'));
 if exists(select from mfc_private.records where id=n and body ? 'printedAt') then raise exception 'prepare-print changes status'; end if;
 perform public.mfc_document('printed',jsonb_build_object('id',n,'mode','half'));
 select body into r from mfc_private.records where id=n;
 if r->>'status'<>'Выдана' or r->>'printCount'<>'1' or r->>'printedAt' is null then raise exception 'printed metadata missing'; end if;
 begin perform public.mfc_document('revoke',jsonb_build_object('id',n,'previous','Выдана','reason','Тест')); raise exception 'operator revoke allowed'; exception when others then if sqlerrm<>'MFC_DENIED' then raise; end if; end;
 begin perform public.mfc_backup(); raise exception 'operator backup allowed'; exception when others then if sqlerrm<>'MFC_DENIED' then raise; end if; end;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'session_id',admin_session,'role','authenticated')::text,true);
 begin perform public.mfc_document('revoke',jsonb_build_object('id',n,'previous','Выдана')); raise exception 'missing reason allowed'; exception when others then if sqlerrm<>'MFC_INPUT' then raise; end if; end;
 perform public.mfc_document('revoke',jsonb_build_object('id',n,'previous','Выдана','reason','Причина проверки'));
 select body into r from mfc_private.records where id=n;
 if r->>'status'<>'Аннулирована' or r->>'revocationReason'<>'Причина проверки' then raise exception 'revocation reason missing'; end if;
 begin perform public.mfc_document('printed',jsonb_build_object('id',n,'mode','a4')); raise exception 'revoked document printable'; exception when others then if sqlerrm<>'MFC_CONFLICT' then raise; end if; end;
 perform public.mfc_document('restore',jsonb_build_object('id',n,'previous','Аннулирована'));
 select body into r from mfc_private.records where id=n;
 if r->>'status'<>'Выдана' or r->>'printCount'<>'1' then raise exception 'restore loses printed state'; end if;
 snap:=public.mfc_backup();
 if snap->>'format'<>'mfc-database-2' or jsonb_array_length(snap->'users')<2 then raise exception 'backup incomplete'; end if;
 if exists(select from jsonb_array_elements(snap->'users') x where x ? 'password' or x ? 'hash' or x ? 'salt') then raise exception 'backup contains password data'; end if;
 select jsonb_object_agg(id::text,id::text) into mapping from mfc_private.staff;
 result:=public.mfc_restore_database(admin_id,snap,mapping);
 if result->>'records'<>'0' or result->>'templates'<>'0' or result->>'users'<>'0' then raise exception 'restore is not additive/idempotent'; end if;
 -- Exercise the insertion path too, using a transient Auth identity.
 insert into auth.users(id,email,aud,role) values(imported_user,'regression-'||imported_user::text||'@staff.example.com','authenticated','authenticated');
 t:=jsonb_set(t,'{id}','"import-test"'); t:=jsonb_set(t,'{num}','"МФЦ-IMPORT"'); t:=jsonb_set(t,'{code}','"IMPORT"');
 r:=r||jsonb_build_object('id',n||'-COPY','token',gen_random_uuid(),'staff','legacy-person','ownerStaff','previous-owner');
 snap:=jsonb_build_object('format','mfc-database-2','users',jsonb_build_array(jsonb_build_object('id','legacy-person','login','regression_import','name','Тест переноса','job','Тест','desk','1','role','operator')),
   'templates',jsonb_build_array(t),'offices','[]'::jsonb,'records',jsonb_build_array(r),'personal',jsonb_build_array(jsonb_build_object('owner','legacy-person','item','pins','value',jsonb_build_array(n||'-COPY'))),'audit','[]'::jsonb);
 result:=public.mfc_restore_database(admin_id,snap,jsonb_build_object('legacy-person',imported_user));
 if result->>'records'<>'1' or result->>'templates'<>'1' or result->>'users'<>'1' then raise exception 'new objects not restored'; end if;
 if not exists(select from mfc_private.staff where id=imported_user and blocked) then raise exception 'restored profile is not blocked'; end if;
 select body into r from mfc_private.records where id=n||'-COPY';
 if r->>'staff'<>'legacy-person' or r->>'ownerStaff'<>imported_user::text then raise exception 'original author or owner lost'; end if;
 if not exists(select from mfc_private.personal where owner=imported_user and item='pins') then raise exception 'personal settings lost'; end if;
 result:=public.mfc_restore_database(admin_id,snap,jsonb_build_object('legacy-person',imported_user));
 if result->>'records'<>'0' or result->>'templates'<>'0' or result->>'users'<>'0' then raise exception 'second restore duplicates data'; end if;
 if public.mfc_verify((select token from mfc_private.records where id=n))<>'issued' then raise exception 'QR status changed'; end if;
 if has_function_privilege('anon','public.mfc_backup()','EXECUTE') or has_function_privilege('authenticated','public.mfc_restore_database(uuid,jsonb,jsonb)','EXECUTE') then raise exception 'invalid public grants'; end if;
end $$;
rollback;
select 'reservation, issuance, print, revoke, backup, merge, grants: passed; fixtures rolled back' as result;
