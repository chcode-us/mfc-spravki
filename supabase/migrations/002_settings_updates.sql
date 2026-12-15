create or replace function public.mfc_staff_write(actor_id uuid, action text, member uuid, details jsonb)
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
 update mfc_private.settings set rev=rev+1 where singleton;
 return true;
end $$;

create or replace function public.mfc_write(op text, p jsonb) returns jsonb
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
