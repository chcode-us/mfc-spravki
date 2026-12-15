-- Additive release: no existing records, numbers or local storage are rewritten.
alter table mfc_private.audit add column details jsonb not null default '{}';
create table mfc_private.reservations (
 owner uuid not null references mfc_private.staff(id) on delete cascade,
 request_id uuid not null, template_id text not null, issue_date date not null,
 number text not null unique, primary key(owner,request_id)
);
alter table mfc_private.reservations enable row level security;
revoke all on mfc_private.reservations from public, anon, authenticated;

create function public.mfc_reserve_number(template_id text, issue_date date, request_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; t jsonb; n text; old mfc_private.reservations;
begin
 perform 1 from mfc_private.settings where singleton for update;
 u:=mfc_private.actor();
 if u.role<>'operator' then raise exception 'MFC_DENIED'; end if;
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

-- Status is kept in its original field for existing clients and QR checks.
-- Printed/revoked metadata is additive and is excluded from the immutable checksum.
create function public.mfc_document(op text,p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; r jsonb; n text:=p->>'id'; stamp text;
begin
 perform 1 from mfc_private.settings where singleton for update;
 u:=mfc_private.actor();
 select body into r from mfc_private.records where id=n for update;
 if r is null then raise exception 'MFC_CONFLICT'; end if;
 stamp:=to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
 if op in ('printed','prepare-print') then
  if r->>'status'='Аннулирована' then raise exception 'MFC_CONFLICT'; end if;
  if coalesce(p->>'mode','') not in ('a4','half','a5') then raise exception 'MFC_INPUT'; end if;
  if op='printed' then
   r:=r||jsonb_build_object('printedAt',stamp,'printedBy',u.id,'printedByName',u.name,'printCount',coalesce((r->>'printCount')::int,0)+1,'printMode',p->>'mode');
  end if;
 elsif op in ('revoke','restore') then
  if u.role<>'admin' then raise exception 'MFC_DENIED'; end if;
  if r->>'status' is distinct from p->>'previous' then raise exception 'MFC_CONFLICT'; end if;
  if op='revoke' then
   if r->>'status'<>'Выдана' or length(trim(coalesce(p->>'reason',''))) not between 3 and 1000 then raise exception 'MFC_INPUT'; end if;
   r:=r||jsonb_build_object('status','Аннулирована','revocationReason',trim(p->>'reason'),'revokedAt',stamp,'revokedBy',u.id);
  else
   r:=r||jsonb_build_object('status','Выдана','restoredAt',stamp,'restoredBy',u.id);
  end if;
 else raise exception 'MFC_INPUT'; end if;
 if op<>'prepare-print' then
  update mfc_private.records set body=r where id=n;
  update mfc_private.settings set rev=rev+1 where singleton;
 end if;
 insert into mfc_private.audit(actor,name,action,target,details) values(u.id,u.name,op,n,p-'id'-'previous');
 return jsonb_build_object('id',n);
end $$;

create function public.mfc_backup() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; result jsonb;
begin
 perform 1 from mfc_private.settings where singleton for update;
 u:=mfc_private.actor();
 if u.role<>'admin' then raise exception 'MFC_DENIED'; end if;
 select jsonb_build_object('format','mfc-database-2','exportedAt',clock_timestamp(),'release','2.1.0',
  'users',(select coalesce(jsonb_agg(x),'[]') from mfc_private.staff x),
  'templates',s.templates,'offices',s.offices,
  'records',(select coalesce(jsonb_agg(body||jsonb_build_object('token',token,'imported',imported)),'[]') from mfc_private.records),
  'personal',(select coalesce(jsonb_agg(x),'[]') from mfc_private.personal x),
  'audit',(select coalesce(jsonb_agg(x order by seq),'[]') from mfc_private.audit x)) into result from mfc_private.settings s;
 insert into mfc_private.audit(actor,name,action) values(u.id,u.name,'backup');
 return result;
end $$;

-- Called only by the authenticated administrative Edge Function. Auth accounts are
-- prepared by that function; all data merges below are one PostgreSQL transaction.
create function public.mfc_restore_database(actor_id uuid,p jsonb,mapping jsonb) returns jsonb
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
  if not exists(select from jsonb_array_elements(s.templates) x where x->>'id'=t->>'id' or lower(x->>'num')=lower(t->>'num') or lower(x->>'code')=lower(t->>'code')) then
   s.templates:=s.templates||jsonb_build_array(t); count_templates:=count_templates+1;
  end if;
 end loop;
 for r in select value from jsonb_array_elements(p->'records') loop
  if not coalesce(r->>'status' in ('Выдана','Аннулирована') and r->>'id' ~ '^[[:alnum:]_.-]{1,80}$'
    and jsonb_typeof(r->'template')='object' and jsonb_typeof(r->'values')='array' and jsonb_typeof(r->'office')='object'
    and length(trim(r->>'applicant')) between 1 and 240 and (r->>'date')::date between date '1800-01-01' and date '2200-12-31',false) then raise exception 'MFC_INPUT'; end if;
  if exists(select from mfc_private.records where id=r->>'id') then continue; end if;
  owner_id:=coalesce((mapping->>(r->>'staff'))::uuid,u.id);
  token_id:=coalesce((r->>'token')::uuid,gen_random_uuid());
  insert into mfc_private.records(id,token,body,issued_by,imported,created)
   values(r->>'id',token_id,(r-'token'-'imported')||case when owner_id::text<>r->>'staff' then jsonb_build_object('ownerStaff',owner_id) else '{}'::jsonb end,owner_id,true,(r->>'created')::timestamptz);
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
  if jsonb_array_length(p->'offices')<>3 then raise exception 'MFC_INPUT'; end if;
  s.offices:=p->'offices';
 end if;
 update mfc_private.settings set templates=s.templates,offices=s.offices,rev=rev+1,config_rev=config_rev+1 where singleton;
 insert into mfc_private.audit(actor,name,action,details) values(u.id,u.name,'restore-database',jsonb_build_object('records',count_records,'templates',count_templates,'users',count_users));
 return jsonb_build_object('records',count_records,'templates',count_templates,'users',count_users);
end $$;

revoke all on function public.mfc_reserve_number(text,date,uuid),public.mfc_document(text,jsonb),public.mfc_backup(),public.mfc_restore_database(uuid,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.mfc_reserve_number(text,date,uuid),public.mfc_document(text,jsonb),public.mfc_backup() to authenticated;
grant execute on function public.mfc_restore_database(uuid,jsonb,jsonb) to service_role;

-- Existing issue/config/import API is retained. Only number allocation is shared.
create or replace function public.mfc_write(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; s mfc_private.settings; r jsonb; t jsonb; f jsonb; v jsonb;
 n text:=p->>'id'; i integer; pos integer; req uuid; result jsonb:='{}'; num integer:=0;
begin
 select * into s from mfc_private.settings for update;
 u:=mfc_private.actor();
 if op in ('revoke','restore') then return public.mfc_document(op,p); end if;
 if op='issue' and u.role='operator' then
   req:=(p->>'request')::uuid;
   if req is null then raise exception 'MFC_INPUT'; end if;
   select id into n from mfc_private.records where issued_by=u.id and request_id=req;
   if found then return jsonb_build_object('id',n); end if;
   select value into t from jsonb_array_elements(s.templates) where value->>'id'=p->>'templateId';
   if t is null or t is distinct from p->'template' then raise exception 'MFC_TEMPLATE'; end if;
   pos:=array_position(array['Общие','Медицина','МВД'],t->>'group')-1;
   if pos is null or (s.offices->pos) is null or not coalesce(
     jsonb_typeof(p->'applicant')='string' and length(trim(p->>'applicant')) between 2 and 240
     and p->>'signature' in ('online','paper') and p->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     and (p->>'date')::date between date '1900-01-01' and date '2200-12-31'
     and jsonb_typeof(p->'values')='array' and jsonb_array_length(p->'values')=jsonb_array_length(t->'fields')
     and octet_length(p::text)<524288,false) then raise exception 'MFC_INPUT'; end if;
   i:=0;
   for f in select value from jsonb_array_elements(t->'fields') loop
     v:=p->'values'->i; i:=i+1;
     if f->>'type'='table' then
       if jsonb_typeof(v)<>'array' or ((f->>'required')::boolean and jsonb_array_length(v)=0)
        or exists(select from jsonb_array_elements(v) a(rowdata) where jsonb_array_length(rowdata)<>jsonb_array_length(f->'options')
          or exists(select from jsonb_array_elements(rowdata) c(cell) where jsonb_typeof(cell)<>'string' or trim(cell#>>'{}')=''))
       then raise exception 'MFC_INPUT'; end if;
     elsif jsonb_typeof(v)<>'string' or ((f->>'required')::boolean and trim(v#>>'{}')='')
       or (f->>'type'='select' and v<>'""' and not (f->'options' @> jsonb_build_array(v)))
       or (f->>'type'='date' and v<>'""' and to_char((v#>>'{}')::date,'YYYY-MM-DD')<>v#>>'{}')
     then raise exception 'MFC_INPUT'; end if;
   end loop;
   n:=public.mfc_reserve_number(p->>'templateId',(p->>'date')::date,req);
   r:=jsonb_build_object('id',n,'created',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'date',p->>'date','applicant',p->>'applicant','signature',p->>'signature','values',p->'values',
     'template',t,'office',s.offices->pos,'staff',u.id,'name',u.name,'desk',u.desk,'job',u.job,'status','Выдана');
   insert into mfc_private.records(id,body,issued_by,request_id) values(n,r,u.id,req);
   delete from mfc_private.personal where owner=u.id and item='draft:'||req::text and value->>'updated'=p->>'updated';
   delete from mfc_private.reservations where owner=u.id and request_id=req;
   result:=jsonb_build_object('id',n);
 elsif u.role<>'admin' then raise exception 'MFC_DENIED';
 elsif op in ('offices','templates') then
   if s.config_rev is distinct from (p->>'version')::bigint then raise exception 'MFC_CONFLICT'; end if;
   if jsonb_typeof(p->'data') is distinct from 'array' or (op='offices' and jsonb_array_length(p->'data')<>3)
    then raise exception 'MFC_INPUT'; end if;
   update mfc_private.settings set config_rev=config_rev+1,
     templates=case when op='templates' then p->'data' else templates end,
     offices=case when op='offices' then p->'data' else offices end where singleton;
 elsif op in ('revoke','restore','delete') then
   if op='delete' then delete from mfc_private.records where id=n and body->>'status'=p->>'previous';
   else update mfc_private.records set body=jsonb_set(body,'{status}',to_jsonb(case when op='restore' then 'Выдана'::text else 'Аннулирована' end))
      where id=n and body->>'status'=p->>'previous'; end if;
   if not found then raise exception 'MFC_CONFLICT'; end if;
 elsif op='import' then
   for r in select value from jsonb_array_elements(p->'records') loop
     if not coalesce(r->>'status' in ('Выдана','Аннулирована') and length(r->>'id') between 1 and 80
       and jsonb_typeof(r->'template')='object' and jsonb_typeof(r->'values')='array',false) then raise exception 'MFC_INPUT'; end if;
     insert into mfc_private.records(id,body,issued_by,imported) values(r->>'id',r-'token'-'imported',u.id,true)
       on conflict(id) do nothing;
     if found then num:=num+1; end if;
   end loop;
   n:=num::text;
   result:=jsonb_build_object('count',num);
 else raise exception 'MFC_INPUT'; end if;
 insert into mfc_private.audit(actor,name,action,target) values(u.id,u.name,op,n);
 update mfc_private.settings set rev=rev+1 where singleton;
 return result;
end $$;

create or replace function public.mfc_read(scope text default 'all') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff := mfc_private.actor(); s mfc_private.settings; result jsonb;
begin
 select * into s from mfc_private.settings;
 result:=jsonb_build_object('rev',s.rev,'configRev',s.config_rev,'me',u.id,'role',u.role);
 if scope='version' then return result; end if;
 if scope='staff' and u.role='admin' then
   return result || jsonb_build_object('members',(select jsonb_agg(id) from mfc_private.staff));
 end if;
 if scope='audit' and u.role='admin' then
   return coalesce((select jsonb_agg(a) from (select ts,name,action,target,details from mfc_private.audit order by seq desc limit 100) a),'[]');
 end if;
 return result || jsonb_build_object('templates',s.templates,'offices',s.offices,
   'users',(select jsonb_agg(x order by x.login) from mfc_private.staff x where u.role='admin' or x.id=u.id),
   'records',coalesce((select jsonb_agg(body || jsonb_build_object('token',token,'imported',imported) order by body->>'created' desc) from mfc_private.records),'[]'),
   'personal',coalesce((select jsonb_object_agg(item,value) from mfc_private.personal where owner=u.id),'{}'));
end $$;


