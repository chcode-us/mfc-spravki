-- Only functions in public are exposed through PostgREST.
create schema mfc_private;
revoke all on schema mfc_private from public, anon, authenticated;
create table mfc_private.staff (
 id uuid primary key references auth.users(id) on delete cascade,
 login text unique not null check (login ~ '^[a-z0-9][a-z0-9_-]{2,39}$'),
 name text not null check (length(trim(name)) between 1 and 240),
 role text not null check (role in ('admin','operator')),
 job text not null, desk text not null default '', blocked boolean not null default false
);
create table mfc_private.settings (
 singleton boolean primary key default true check(singleton),
 templates jsonb not null default '[]', offices jsonb not null default '[]',
 rev bigint not null default 1, config_rev bigint not null default 1
);
insert into mfc_private.settings default values;
create table mfc_private.records (
 id text primary key, token uuid unique not null default gen_random_uuid(),
 body jsonb not null, imported boolean not null default false,
 issued_by uuid not null, request_id uuid, unique (issued_by,request_id),
 created timestamptz not null default clock_timestamp()
);
create table mfc_private.personal (
 owner uuid references mfc_private.staff(id) on delete cascade, item text,
 value jsonb not null, primary key(owner,item)
);
create table mfc_private.audit (
 seq bigint generated always as identity primary key,
 ts timestamptz default clock_timestamp(), actor uuid not null, name text not null,
 action text not null, target text
);
alter table mfc_private.staff enable row level security;
alter table mfc_private.settings enable row level security;
alter table mfc_private.records enable row level security;
alter table mfc_private.personal enable row level security;
alter table mfc_private.audit enable row level security;
revoke all on all tables in schema mfc_private from public, anon, authenticated;

create function mfc_private.actor() returns mfc_private.staff
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff;
begin
 select * into u from mfc_private.staff where id=auth.uid() and not blocked;
 if not found or not exists(select 1 from auth.sessions where user_id=u.id and id=(auth.jwt()->>'session_id')::uuid)
 then raise exception 'MFC_DENIED'; end if;
 return u;
end $$;

create function public.mfc_read(scope text default 'all') returns jsonb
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
   return coalesce((select jsonb_agg(a) from (select ts,name,action,target from mfc_private.audit order by seq desc limit 100) a),'[]');
 end if;
 return result || jsonb_build_object('templates',s.templates,'offices',s.offices,
   'users',(select jsonb_agg(x order by x.login) from mfc_private.staff x where u.role='admin' or x.id=u.id),
   'records',coalesce((select jsonb_agg(body || jsonb_build_object('token',token,'imported',imported) order by body->>'created' desc) from mfc_private.records),'[]'),
   'personal',coalesce((select jsonb_object_agg(item,value) from mfc_private.personal where owner=u.id),'{}'));
end $$;

create function public.mfc_personal(k text, v jsonb, previous text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff := mfc_private.actor(); old_value jsonb;
begin
 if k is null or (k not in ('compact','portalTable','favorites','pins') and k !~ '^draft:[a-f0-9-]{36}$')
   or octet_length(v::text)>524288 then raise exception 'MFC_INPUT'; end if;
 perform 1 from mfc_private.staff where id=u.id for update;
 select value into old_value from mfc_private.personal where owner=u.id and item=k;
 if k like 'draft:%' and (old_value->>'updated') is distinct from previous then return false; end if;
 if v is null or v='null'::jsonb then
   delete from mfc_private.personal where owner=u.id and item=k;
 else
   insert into mfc_private.personal values(u.id,k,v) on conflict(owner,item) do update set value=excluded.value;
 end if;
 return true;
end $$;

create function public.mfc_verify(code uuid) returns text
language sql stable security definer set search_path = '' as $$
 select case when body->>'status'='Аннулирована' then 'revoked' when imported then 'imported' else 'issued' end
 from mfc_private.records where token=code;
$$;

-- The Edge Function validates the caller's Auth token before passing their UUID.
create function public.mfc_staff_write(actor_id uuid, action text, member uuid, details jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff;
begin
 perform 1 from mfc_private.settings for update;
 select * into u from mfc_private.staff where id=actor_id and role='admin' and not blocked;
 if not found or (member=actor_id and (action<>'edit' or details->>'role' is distinct from 'admin')) then raise exception 'MFC_DENIED'; end if;
 if action='add' then
   insert into mfc_private.staff(id,login,name,role,job,desk) values(member,details->>'login',details->>'name',details->>'role',details->>'job',coalesce(details->>'desk',''));
 elsif action='edit' then
   update mfc_private.staff set login=details->>'login',name=details->>'name',role=details->>'role',job=details->>'job',desk=coalesce(details->>'desk','') where id=member;
 elsif action='remove' then
   delete from mfc_private.staff where id=member;
 elsif action in ('block','unblock') then
   update mfc_private.staff set blocked=(action='block') where id=member;
 else raise exception 'MFC_INPUT'; end if;
 if not found then raise exception 'MFC_CONFLICT'; end if;
 insert into mfc_private.audit(actor,name,action,target) values(u.id,u.name,action,member::text);
 update mfc_private.settings set rev=rev+1;
 return true;
end $$;

create function public.mfc_write(op text, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u mfc_private.staff; s mfc_private.settings; r jsonb; t jsonb; f jsonb; v jsonb;
 n text:=p->>'id'; i integer; pos integer; req uuid; result jsonb:='{}'; num integer:=0;
begin
 select * into s from mfc_private.settings for update;
 u:=mfc_private.actor();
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
   loop
     n:=regexp_replace(t->>'num','^МФЦ-','')||'-'||substr(p->>'date',3,2)||'-'||upper(substr(gen_random_uuid()::text,1,8));
     exit when not exists(select from mfc_private.records where id=n);
   end loop;
   r:=jsonb_build_object('id',n,'created',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
     'date',p->>'date','applicant',p->>'applicant','signature',p->>'signature','values',p->'values',
     'template',t,'office',s.offices->pos,'staff',u.id,'name',u.name,'desk',u.desk,'job',u.job,'status','Выдана');
   insert into mfc_private.records(id,body,issued_by,request_id) values(n,r,u.id,req);
   delete from mfc_private.personal where owner=u.id and item='draft:'||req::text and value->>'updated'=p->>'updated';
   result:=jsonb_build_object('id',n);
 elsif u.role<>'admin' then raise exception 'MFC_DENIED';
 elsif op in ('offices','templates') then
   if s.config_rev is distinct from (p->>'version')::bigint then raise exception 'MFC_CONFLICT'; end if;
   if jsonb_typeof(p->'data') is distinct from 'array' or (op='offices' and jsonb_array_length(p->'data')<>3)
    then raise exception 'MFC_INPUT'; end if;
   update mfc_private.settings set config_rev=config_rev+1,
     templates=case when op='templates' then p->'data' else templates end,
     offices=case when op='offices' then p->'data' else offices end;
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
 update mfc_private.settings set rev=rev+1;
 return result;
end $$;
revoke execute on all functions in schema mfc_private from public,anon,authenticated;
revoke execute on function public.mfc_write(text,jsonb), public.mfc_read(text), public.mfc_personal(text,jsonb,text), public.mfc_verify(uuid), public.mfc_staff_write(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.mfc_write(text,jsonb), public.mfc_read(text), public.mfc_personal(text,jsonb,text) to authenticated;
grant execute on function public.mfc_verify(uuid) to anon,authenticated;
grant execute on function public.mfc_staff_write(uuid,text,uuid,jsonb) to service_role;
