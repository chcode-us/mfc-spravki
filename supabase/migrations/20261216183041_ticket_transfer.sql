create or replace function public.mfc_backup() returns jsonb
language plpgsql security definer set search_path='' as $$
declare snapshot jsonb;
begin
  if (select archive_only from mfc_private.settings where singleton) then raise exception 'MFC_MAINTENANCE'; end if;
  snapshot:=mfc_private.mfc_backup();
  return snapshot || jsonb_build_object('tickets',(select coalesce(jsonb_agg(t order by service_day,number),'[]') from mfc_private.tickets t));
end $$;
alter function public.mfc_restore_database(uuid,jsonb,jsonb) set schema mfc_private;
create function public.mfc_restore_database(actor_id uuid,p jsonb,mapping jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; t mfc_private.tickets; added integer:=0;
begin
  if (select archive_only from mfc_private.settings where singleton) then raise exception 'MFC_MAINTENANCE'; end if;
  result:=mfc_private.mfc_restore_database(actor_id,p,mapping);
  for t in select * from jsonb_populate_recordset(null::mfc_private.tickets,coalesce(p->'tickets','[]')) loop
    if exists(select from mfc_private.tickets where id=t.id) then continue; end if;
    if t.purpose not in ('Первичная проверка','Повторная проверка','Сверка оригиналов') then raise exception 'MFC_INPUT'; end if;
    t.issuer:=coalesce((mapping->>t.issuer::text)::uuid,t.issuer);
    t.assignee:=coalesce((mapping->>t.assignee::text)::uuid,t.assignee);
    if t.status='called' and not exists(select from mfc_private.staff where id=t.assignee and role='operator' and not blocked) then
      t.status:='waiting'; t.assignee:=null; t.called_at:=null; t.desk:=null;
    end if;
    insert into mfc_private.tickets select t.*;
    added:=added+1;
  end loop;
  return result||jsonb_build_object('tickets',added);
end $$;
revoke all on function mfc_private.mfc_restore_database(uuid,jsonb,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.mfc_restore_database(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.mfc_restore_database(uuid,jsonb,jsonb) to service_role;
