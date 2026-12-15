-- Preserve reservation retry and original authors across multiple transfers.
create or replace function public.mfc_reserve_number(template_id text, issue_date date, request_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; t jsonb; n text; old mfc_private.reservations;
begin
 perform 1 from mfc_private.settings where singleton for update;
 u:=mfc_private.actor();
 if u.role<>'operator' then raise exception 'MFC_DENIED'; end if;
 select id into n from mfc_private.records r where r.issued_by=u.id and r.request_id=mfc_reserve_number.request_id;
 if found then return n; end if;
 if request_id is null or issue_date is null or issue_date not between date '1900-01-01' and date '2200-12-31' then raise exception 'MFC_INPUT'; end if;
 select value into t from mfc_private.settings s, jsonb_array_elements(s.templates) where value->>'id'=template_id;
 if t is null then raise exception 'MFC_TEMPLATE'; end if;
 select * into old from mfc_private.reservations r where r.owner=u.id and r.request_id=mfc_reserve_number.request_id;
 if found and old.template_id=template_id and old.issue_date=issue_date then return old.number; end if;
 loop
  n:=regexp_replace(t->>'num','^МФЦ-','')||'-'||to_char(issue_date,'YY')||'-'||upper(substr(gen_random_uuid()::text,1,8));
  exit when not exists(select from mfc_private.records where id=n) and not exists(select from mfc_private.reservations where number=n);
 end loop;
 insert into mfc_private.reservations as reserved values(u.id,request_id,template_id,issue_date,n)
 on conflict on constraint reservations_pkey do update set template_id=excluded.template_id,issue_date=excluded.issue_date,number=excluded.number;
 return n;
end $$;


create or replace function public.mfc_restore_database(actor_id uuid,p jsonb,mapping jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; s mfc_private.settings; item jsonb; t jsonb; r jsonb;
 member uuid; owner_id uuid; token_id uuid; count_records int:=0; count_templates int:=0; count_users int:=0;
begin
 perform 1 from mfc_private.settings where singleton for update;
 select * into u from mfc_private.staff where id=actor_id and role='admin' and not blocked;
 if not found then raise exception 'MFC_DENIED'; end if;
 if p->>'format' is distinct from 'mfc-database-2' or octet_length(p::text)>10485760
   or jsonb_typeof(p->'records') is distinct from 'array' or jsonb_typeof(p->'templates') is distinct from 'array'
   or jsonb_typeof(p->'users') is distinct from 'array' then raise exception 'MFC_INPUT'; end if;
 select * into s from mfc_private.settings where singleton;
 for item in select value from jsonb_array_elements(p->'users') loop
  member:=(mapping->>(item->>'id'))::uuid;
  if member is null then raise exception 'MFC_INPUT'; end if;
  insert into mfc_private.staff(id,login,name,role,job,desk,blocked)
   values(member,lower(item->>'login'),item->>'name',item->>'role',item->>'job',coalesce(item->>'desk',''),true)
   on conflict do nothing;
  if found then count_users:=count_users+1; end if;
 end loop;
 for t in select value from jsonb_array_elements(p->'templates') loop
  if not coalesce(jsonb_typeof(t->'fields')='array' and t->>'group' in ('Общие','Медицина','МВД')
    and length(t->>'num') between 1 and 40 and length(t->>'id') between 1 and 240
    and length(t->>'body') between 1 and 20000 and length(t->>'title') between 1 and 240 and length(t->>'code') between 1 and 240,false) then raise exception 'MFC_INPUT'; end if;
  if not exists(select from jsonb_array_elements(s.templates) x where x->>'id'=t->>'id' or lower(x->>'num') in (lower(t->>'num'),lower(t->>'code')) or lower(x->>'code') in (lower(t->>'num'),lower(t->>'code'))) then
   s.templates:=s.templates||jsonb_build_array(t); count_templates:=count_templates+1;
  end if;
 end loop;
 for r in select value from jsonb_array_elements(p->'records') loop
  if not coalesce(r->>'status' in ('Выдана','Аннулирована') and r->>'id' ~ '^[[:alnum:]_.-]{1,80}$'
    and jsonb_typeof(r->'template')='object' and jsonb_typeof(r->'values')='array' and jsonb_typeof(r->'office')='object'
    and length(trim(r->>'applicant')) between 1 and 240 and (r->>'date')::date between date '1800-01-01' and date '2200-12-31',false) then raise exception 'MFC_INPUT'; end if;
  if exists(select from mfc_private.records where id=r->>'id') then continue; end if;
  owner_id:=coalesce((mapping->>(r->>'ownerStaff'))::uuid,(mapping->>(r->>'staff'))::uuid);
  token_id:=coalesce((r->>'token')::uuid,gen_random_uuid());
  insert into mfc_private.records(id,token,body,issued_by,imported,created)
   values(r->>'id',token_id,(r-'token'-'imported')||case when owner_id is not null and owner_id::text<>r->>'staff' then jsonb_build_object('ownerStaff',owner_id) else '{}'::jsonb end,coalesce(owner_id,u.id),true,(r->>'created')::timestamptz);
  count_records:=count_records+1;
 end loop;
 for item in select value from jsonb_array_elements(coalesce(p->'personal','[]')) loop
  owner_id:=(mapping->>(item->>'owner'))::uuid;
  if owner_id is not null and (item->>'item' in ('favorites','pins','compact','portalTable') or item->>'item' ~ '^draft:[a-f0-9-]{36}$') and octet_length((item->'value')::text)<524288 then
   insert into mfc_private.personal values(owner_id,item->>'item',item->'value') on conflict do nothing;
  end if;
 end loop;
 for item in select value from jsonb_array_elements(coalesce(p->'audit','[]')) loop
  if length(item->>'action') between 1 and 80 and length(item->>'name') between 1 and 240 and not exists(
    select from mfc_private.audit a where a.ts=(item->>'ts')::timestamptz and a.name=item->>'name' and a.action=item->>'action' and a.target is not distinct from item->>'target') then
   insert into mfc_private.audit(ts,actor,name,action,target,details) values((item->>'ts')::timestamptz,coalesce((mapping->>(item->>'actor'))::uuid,u.id),item->>'name',item->>'action',item->>'target',coalesce(item->'details','{}'));
  end if;
 end loop;
 if coalesce((p->>'restoreOffices')::boolean,false) then
  if jsonb_array_length(p->'offices')<>3 or exists(select from jsonb_array_elements(p->'offices') o, unnest(array['name','address','contacts','details','post','head']) k where jsonb_typeof(o->k) is distinct from 'string' or length(o->>k)>2000) then raise exception 'MFC_INPUT'; end if;
  s.offices:=p->'offices';
 end if;
 update mfc_private.settings set templates=s.templates,offices=s.offices,rev=rev+1,config_rev=config_rev+1 where singleton;
 insert into mfc_private.audit(actor,name,action,details) values(u.id,u.name,'restore-database',jsonb_build_object('records',count_records,'templates',count_templates,'users',count_users));
 return jsonb_build_object('records',count_records,'templates',count_templates,'users',count_users);
end $$;

