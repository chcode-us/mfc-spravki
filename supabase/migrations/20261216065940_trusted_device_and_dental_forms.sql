create table mfc_private.trusted_devices (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  owner uuid not null references mfc_private.staff(id) on delete cascade,
  factor uuid not null references auth.mfa_factors(id) on delete cascade,
  password_version bytea not null,
  expires_at timestamptz not null default now() + interval '30 days',
  attempts integer not null default 0,
  window_start timestamptz not null default now()
);
alter table mfc_private.trusted_devices enable row level security;
revoke all on mfc_private.trusted_devices from public, anon, authenticated;

create function public.mfc_trust_device(device_hash text, factor_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare u mfc_private.staff := mfc_private.actor();
begin
  if auth.jwt()->>'aal' is distinct from 'aal2' or not exists
    (select from auth.mfa_factors where id=factor_id and user_id=u.id and status='verified' and factor_type='totp')
  then raise exception 'MFC_DENIED'; end if;
  delete from mfc_private.trusted_devices where expires_at <= now();
  insert into mfc_private.trusted_devices(digest,owner,factor,password_version)
  select device_hash,u.id,factor_id,pg_catalog.sha256(convert_to(encrypted_password,'UTF8'))
  from auth.users where id=u.id;
end $$;
create function public.mfc_forget_devices()
returns void language plpgsql security definer set search_path='' as $$
declare u mfc_private.staff := mfc_private.actor();
begin
  delete from mfc_private.trusted_devices where owner=u.id;
end $$;

-- Only the sign-in Edge Function can redeem a proof. Count attempts atomically.
create function public.mfc_claim_device(device_hash text)
returns table(owner_id uuid, factor_id uuid, account_email text)
language sql security definer set search_path='' as $$
  update mfc_private.trusted_devices d
  set attempts=case when d.window_start <= now()-interval '10 minutes' then 1 else d.attempts+1 end,
      window_start=case when d.window_start <= now()-interval '10 minutes' then now() else d.window_start end
  from auth.users u, mfc_private.staff s, auth.mfa_factors f
  where d.digest=device_hash and d.owner=u.id and s.id=u.id and not s.blocked
    and d.expires_at>now() and (u.banned_until is null or u.banned_until<=now())
    and d.password_version=pg_catalog.sha256(convert_to(u.encrypted_password,'UTF8'))
    and f.user_id=u.id and f.id=d.factor and f.status='verified'
    and (d.attempts<8 or d.window_start <= now()-interval '10 minutes')
  returning u.id,f.id,u.email::text;
$$;
revoke all on function public.mfc_claim_device(text),public.mfc_trust_device(text,uuid),public.mfc_forget_devices() from public,anon,authenticated;
grant execute on function public.mfc_claim_device(text) to service_role;
grant execute on function public.mfc_trust_device(text,uuid),public.mfc_forget_devices() to authenticated;

-- Append only absent templates, preserving administrator edits and existing records.
do $$
declare candidate jsonb;
begin
  for candidate in select value from jsonb_array_elements($forms$[{"id":"66","num":"МФЦ-066","code":"СТ-ЗАП","title":"Справка о записи на приём к стоматологу","group":"Медицина","body":"Заявитель: {Заявитель}.\nЗапись на стоматологический приём: {Дата приёма} в {Время приёма}.\nМедицинская организация: {Клиника}.\nАдрес приёма: {Адрес клиники}.\nВрач-стоматолог: {Врач}.","fields":[{"name":"Дата приёма","type":"date","required":true},{"name":"Время приёма","type":"time","required":true},{"name":"Клиника","type":"text","required":true},{"name":"Адрес клиники","type":"text","required":true},{"name":"Врач","type":"text","required":true}],"anonymous":false},{"id":"67","num":"МФЦ-067","code":"СТ-ПРМ","title":"Справка о завершении приёма у стоматолога","group":"Медицина","body":"Заявитель: {Заявитель}.\nПриём у стоматолога завершён {Дата приёма} в {Время окончания}. Начало приёма: {Время начала}.\nМедицинская организация: {Клиника}.\nВрач-стоматолог: {Врач}.","fields":[{"name":"Дата приёма","type":"date","required":true},{"name":"Время начала","type":"time","required":true},{"name":"Время окончания","type":"time","required":true},{"name":"Клиника","type":"text","required":true},{"name":"Врач","type":"text","required":true}],"anonymous":false}]$forms$::jsonb) loop
    update mfc_private.settings set templates=templates||jsonb_build_array(candidate),
      rev=rev+1, config_rev=config_rev+1
    where singleton and not exists(select from jsonb_array_elements(templates) t
      where t->>'id'=candidate->>'id' or t->>'num'=candidate->>'num' or t->>'code'=candidate->>'code');
  end loop;
end $$;
