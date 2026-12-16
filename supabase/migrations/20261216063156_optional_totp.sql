-- Preserve every record and permission; require AAL2 only for users who opt in to MFA.
create or replace function mfc_private.actor()
returns mfc_private.staff
language plpgsql security definer set search_path = ''
as $$
declare u mfc_private.staff;
begin
  select * into u from mfc_private.staff where id = auth.uid() and not blocked;
  if not found or not exists (
    select 1 from auth.sessions
    where user_id = u.id and id = (auth.jwt()->>'session_id')::uuid
  ) then raise exception 'MFC_DENIED'; end if;
  if exists (
    select 1 from auth.mfa_factors where user_id = u.id and status = 'verified'
  ) and coalesce(auth.jwt()->>'aal', 'aal1') <> 'aal2'
  then raise exception 'MFC_MFA_REQUIRED'; end if;
  return u;
end;
$$;
revoke all on function mfc_private.actor() from public, anon, authenticated;
