-- Existing forms may have been edited in the template builder.
do $$
declare
  added jsonb;
  existing jsonb;
  candidates constant jsonb := $forms$
[
  {
    "id": "77",
    "num": "МФЦ-077",
    "code": "ПРМ-ПК",
    "title": "Расписка о приёме комплекта документов",
    "group": "Общие",
    "body": "Заявитель: {Заявитель}.\nПринят комплект документов по обращению № {Номер обращения}. Перечень принятого: {Принятые документы}.",
    "fields": [
      {
        "name": "Номер обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Принятые документы",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "78",
    "num": "МФЦ-078",
    "code": "ОП-ДОК",
    "title": "Опись переданных оригиналов",
    "group": "Общие",
    "body": "Заявитель: {Заявитель}.\nПо обращению № {Номер обращения} переданы следующие оригиналы: {Перечень оригиналов}.",
    "fields": [
      {
        "name": "Номер обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Перечень оригиналов",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "79",
    "num": "МФЦ-079",
    "code": "УВ-ДОП",
    "title": "Уведомление о дополнении комплекта",
    "group": "Общие",
    "body": "Заявитель: {Заявитель}.\nДля продолжения проверки обращения № {Номер обращения} требуется представить: {Недостающие документы}.",
    "fields": [
      {
        "name": "Номер обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Недостающие документы",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "80",
    "num": "МФЦ-080",
    "code": "ПРВ-ИТ",
    "title": "Лист результата проверки документов",
    "group": "Общие",
    "body": "Заявитель: {Заявитель}.\nПо обращению № {Номер обращения} выполнена проверка. Результат: {Результат проверки}.",
    "fields": [
      {
        "name": "Номер обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Результат проверки",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "81",
    "num": "МФЦ-081",
    "code": "ИНФ-СТ",
    "title": "Сведения о ходе рассмотрения обращения",
    "group": "Общие",
    "body": "Заявитель: {Заявитель}.\nСостояние обращения № {Номер обращения}: {Текущий этап}.",
    "fields": [
      {
        "name": "Номер обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Текущий этап",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "82",
    "num": "МФЦ-082",
    "code": "ВЗВ-ОР",
    "title": "Акт возврата оригиналов заявителю",
    "group": "Общие",
    "body": "Заявитель: {Заявитель}.\nВозвращены оригиналы по обращению № {Номер обращения}: {Возвращённые документы}.",
    "fields": [
      {
        "name": "Номер обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Возвращённые документы",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  }
]
$forms$::jsonb;
begin
  select templates into strict existing from mfc_private.settings where singleton for update;
  select jsonb_agg(candidate order by position) into added
  from jsonb_array_elements(candidates) with ordinality as items(candidate,position)
  where not exists (
    select from jsonb_array_elements(existing) t
    where t->>'id'=candidate->>'id' or t->>'num'=candidate->>'num' or t->>'code'=candidate->>'code'
  );
  if added is not null then
    update mfc_private.settings set templates=existing||added, rev=rev+1, config_rev=config_rev+1 where singleton;
  end if;
end $$;

create function public.mfc_service_mode() returns boolean language sql stable security definer set search_path='' as $$
  select archive_only from mfc_private.settings where singleton
$$;
revoke all on function public.mfc_service_mode() from public;
grant execute on function public.mfc_service_mode() to anon,authenticated;

-- Return an unfinished check to the queue if its operator loses access.
create function mfc_private.release_staff_ticket() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='DELETE' or new.blocked or new.role<>'operator' then
    update mfc_private.tickets set status='waiting',assignee=null,desk=null,called_at=null
    where assignee=old.id and status='called';
  end if;
  return null;
end $$;
create trigger release_staff_ticket after update of blocked,role or delete on mfc_private.staff
for each row execute function mfc_private.release_staff_ticket();
