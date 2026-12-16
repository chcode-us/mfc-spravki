-- Archive-only rollout. The flag is owned by the database and checked on each write.
alter table mfc_private.settings add column archive_only boolean not null default true;
alter table mfc_private.staff drop constraint staff_role_check,
  add constraint staff_role_check check(role in ('admin','operator','registrar'));

create table mfc_private.tickets (
  id uuid primary key default gen_random_uuid(),
  issuer uuid not null, request_id uuid not null, unique(issuer,request_id),
  service_day date not null, number integer not null check(number>0), unique(service_day,number),
  purpose text not null, status text not null default 'waiting' check(status in ('waiting','called','accepted','correction','cancelled')),
  created_at timestamptz not null default now(), called_at timestamptz, finished_at timestamptz,
  assignee uuid, desk text
);
create unique index tickets_active_staff on mfc_private.tickets(assignee) where status='called';
create index tickets_waiting on mfc_private.tickets(service_day,number) where status='waiting';
alter table mfc_private.tickets enable row level security;
revoke all on mfc_private.tickets from public,anon,authenticated;

create function public.mfc_queue(op text, p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  u mfc_private.staff := mfc_private.actor();
  today date := (now() at time zone 'Europe/Samara')::date;
  ticket mfc_private.tickets;
  reason text := p->>'purpose';
begin
  if (select archive_only from mfc_private.settings where singleton) then raise exception 'MFC_MAINTENANCE'; end if;
  if op='list' then
    return coalesce((select jsonb_agg(t order by service_day,number) from mfc_private.tickets t
      where status in ('waiting','called') or service_day=today or finished_at >= (today::timestamp at time zone 'Europe/Samara')), '[]');
  elsif op='issue' and u.role='registrar' then
    if reason is null or reason not in ('Первичная проверка','Повторная проверка','Сверка оригиналов') or p->>'request' is null then raise exception 'MFC_INPUT'; end if;
    perform pg_advisory_xact_lock(684976,1);
    select * into ticket from mfc_private.tickets where issuer=u.id and request_id=(p->>'request')::uuid;
    if not found then
      insert into mfc_private.tickets(issuer,request_id,service_day,number,purpose)
        select u.id,(p->>'request')::uuid,today,coalesce(max(number),0)+1,reason from mfc_private.tickets where service_day=today
        returning * into ticket;
    end if;
  elsif op='call' and u.role='operator' then
    perform pg_advisory_xact_lock(684977,hashtext(u.id::text));
    select * into ticket from mfc_private.tickets where assignee=u.id and status='called';
    if not found then
      update mfc_private.tickets set status='called',assignee=u.id,desk=u.desk,called_at=now()
      where id=(select id from mfc_private.tickets where status='waiting' order by service_day,number limit 1 for update skip locked)
      returning * into ticket;
      if not found then raise exception 'MFC_QUEUE_EMPTY'; end if;
    end if;
  elsif op in ('accepted','correction') and u.role='operator' then
    update mfc_private.tickets set status=op,finished_at=coalesce(finished_at,now())
    where id=(p->>'id')::uuid and assignee=u.id and status in ('called',op) returning * into ticket;
    if not found then raise exception 'MFC_CONFLICT'; end if;
  elsif op='cancel' and u.role='registrar' then
    update mfc_private.tickets set status='cancelled',finished_at=coalesce(finished_at,now())
    where id=(p->>'id')::uuid and issuer=u.id and status in ('waiting','cancelled') returning * into ticket;
    if not found then raise exception 'MFC_CONFLICT'; end if;
  else raise exception 'MFC_DENIED';
  end if;
  return to_jsonb(ticket);
end $$;

alter function public.mfc_read(text) set schema mfc_private;
create function public.mfc_read(scope text default 'all') returns jsonb
language plpgsql security definer set search_path='' as $$
declare u mfc_private.staff := mfc_private.actor(); locked boolean; meta jsonb;
begin
  select archive_only into strict locked from mfc_private.settings where singleton;
  meta:=mfc_private.mfc_read('version') || jsonb_build_object('archiveOnly',locked);
  if scope='version' then return meta; end if;
  if scope in ('audit','staff') then
    if locked or u.role<>'admin' then raise exception 'MFC_DENIED'; end if;
    return mfc_private.mfc_read(scope);
  end if;
  if u.role='registrar' then
    return meta || jsonb_build_object('users',jsonb_build_array(to_jsonb(u)),'templates','[]'::jsonb,
      'offices','[]'::jsonb,'records','[]'::jsonb,'personal','{}'::jsonb);
  end if;
  return mfc_private.mfc_read(scope) || meta;
end $$;

alter function public.mfc_write(text,jsonb) set schema mfc_private;
create function public.mfc_write(op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if (mfc_private.actor()).role='registrar' then raise exception 'MFC_DENIED'; end if;
  if (select archive_only from mfc_private.settings where singleton)  then raise exception 'MFC_MAINTENANCE'; end if;
  return mfc_private.mfc_write(op,p);
end $$;

alter function public.mfc_reserve_number(text,date,uuid) set schema mfc_private;
create function public.mfc_reserve_number(template_id text,issue_date date,request_id uuid) returns text
language plpgsql security definer set search_path='' as $$
begin
  if (mfc_private.actor()).role='registrar' then raise exception 'MFC_DENIED'; end if;
  if (select archive_only from mfc_private.settings where singleton)  then raise exception 'MFC_MAINTENANCE'; end if;
  return mfc_private.mfc_reserve_number(template_id,issue_date,request_id);
end $$;

alter function public.mfc_backup() set schema mfc_private;
create function public.mfc_backup() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if (mfc_private.actor()).role='registrar' then raise exception 'MFC_DENIED'; end if;
  if (select archive_only from mfc_private.settings where singleton)  then raise exception 'MFC_MAINTENANCE'; end if;
  return mfc_private.mfc_backup();
end $$;

alter function public.mfc_document(text,jsonb) set schema mfc_private;
create function public.mfc_document(op text,p jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if (mfc_private.actor()).role='registrar' then raise exception 'MFC_DENIED'; end if;
  if (select archive_only from mfc_private.settings where singleton) and op not in ('printed','prepare-print') then raise exception 'MFC_MAINTENANCE'; end if;
  return mfc_private.mfc_document(op,p);
end $$;
revoke all on function mfc_private.mfc_read(text), mfc_private.mfc_write(text,jsonb), mfc_private.mfc_reserve_number(text,date,uuid), mfc_private.mfc_backup(), mfc_private.mfc_document(text,jsonb) from public,anon,authenticated;
revoke all on function public.mfc_read(text), public.mfc_write(text,jsonb), public.mfc_reserve_number(text,date,uuid), public.mfc_backup(), public.mfc_document(text,jsonb), public.mfc_queue(text,jsonb) from public,anon,authenticated;
grant execute on function public.mfc_read(text), public.mfc_write(text,jsonb), public.mfc_reserve_number(text,date,uuid), public.mfc_backup(), public.mfc_document(text,jsonb), public.mfc_queue(text,jsonb) to authenticated;
