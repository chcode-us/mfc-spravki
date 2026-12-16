-- Existing forms may have been edited in the template builder.
do $$
declare
  added jsonb;
  existing jsonb;
  candidates constant jsonb := $forms$
[
  {
    "id": "68",
    "num": "МФЦ-068",
    "code": "СТ-ОСМ",
    "title": "Справка о профилактическом осмотре у стоматолога",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nДата осмотра: {Дата осмотра}. Цель осмотра: {Цель осмотра}.\nЗапись в медицинской карте № {Номер карты}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата осмотра",
        "type": "date",
        "required": true
      },
      {
        "name": "Цель осмотра",
        "type": "select",
        "required": true,
        "options": [
          "Плановый осмотр",
          "Повторный осмотр",
          "Осмотр перед лечением"
        ]
      },
      {
        "name": "Номер карты",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "69",
    "num": "МФЦ-069",
    "code": "СТ-ГИГ",
    "title": "Справка о профессиональной гигиене полости рта",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nДата проведения: {Дата процедуры}.\nВыполненные процедуры: {Выполненные процедуры}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата процедуры",
        "type": "date",
        "required": true
      },
      {
        "name": "Выполненные процедуры",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "70",
    "num": "МФЦ-070",
    "code": "СТ-ЛЕЧ",
    "title": "Справка о лечении зуба",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nДата лечения: {Дата лечения}. Зуб № {Номер зуба}.\nСведения о выполненном лечении: {Выполненное лечение}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата лечения",
        "type": "date",
        "required": true
      },
      {
        "name": "Номер зуба",
        "type": "text",
        "required": true
      },
      {
        "name": "Выполненное лечение",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "71",
    "num": "МФЦ-071",
    "code": "СТ-УДЛ",
    "title": "Справка об удалении зуба",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nДата удаления: {Дата удаления}. Время: {Время удаления}.\nПо записи в медицинской карте № {Номер карты} произведено удаление зуба № {Номер зуба}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата удаления",
        "type": "date",
        "required": true
      },
      {
        "name": "Время удаления",
        "type": "time",
        "required": true
      },
      {
        "name": "Номер зуба",
        "type": "text",
        "required": true
      },
      {
        "name": "Номер карты",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "72",
    "num": "МФЦ-072",
    "code": "СТ-РЕН",
    "title": "Справка о рентгенологическом исследовании зубов",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nДата исследования: {Дата исследования}.\nВид исследования: {Вид исследования}. Область: {Область исследования}.\nИдентификатор снимка: {Номер снимка}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата исследования",
        "type": "date",
        "required": true
      },
      {
        "name": "Вид исследования",
        "type": "select",
        "required": true,
        "options": [
          "Прицельный снимок",
          "Панорамный снимок",
          "Конусно-лучевая компьютерная томография"
        ]
      },
      {
        "name": "Область исследования",
        "type": "text",
        "required": true
      },
      {
        "name": "Номер снимка",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "73",
    "num": "МФЦ-073",
    "code": "СТ-ОРТ",
    "title": "Справка о консультации ортодонта",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nКонсультация состоялась {Дата консультации}.\nЦель обращения: {Цель обращения}. Номер медицинской карты: {Номер карты}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата консультации",
        "type": "date",
        "required": true
      },
      {
        "name": "Цель обращения",
        "type": "text",
        "required": true
      },
      {
        "name": "Номер карты",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "74",
    "num": "МФЦ-074",
    "code": "СТ-ПРО",
    "title": "Справка о зубном протезировании",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nДата приёма: {Дата приёма}.\nВид конструкции: {Вид конструкции}. Этап протезирования: {Этап протезирования}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Дата приёма",
        "type": "date",
        "required": true
      },
      {
        "name": "Вид конструкции",
        "type": "text",
        "required": true
      },
      {
        "name": "Этап протезирования",
        "type": "select",
        "required": true,
        "options": [
          "Снятие слепков",
          "Примерка",
          "Установка",
          "Коррекция"
        ]
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "75",
    "num": "МФЦ-075",
    "code": "СТ-ПЕР",
    "title": "Справка о переносе приёма у стоматолога",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nПрежняя запись: {Прежняя дата} в {Прежнее время}.\nНовая запись: {Новая дата} в {Новое время}.\nАдрес приёма: {Адрес клиники}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Прежняя дата",
        "type": "date",
        "required": true
      },
      {
        "name": "Прежнее время",
        "type": "time",
        "required": true
      },
      {
        "name": "Новая дата",
        "type": "date",
        "required": true
      },
      {
        "name": "Новое время",
        "type": "time",
        "required": true
      },
      {
        "name": "Адрес клиники",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
        "type": "text",
        "required": true
      }
    ],
    "anonymous": false
  },
  {
    "id": "76",
    "num": "МФЦ-076",
    "code": "СТ-КУР",
    "title": "Справка о прохождении курса стоматологического лечения",
    "group": "Медицина",
    "body": "Пациент: {Заявитель}.\nПериод лечения: с {Начало периода} по {Конец периода}.\nКоличество посещений: {Количество посещений}. Выполненные работы: {Выполненные работы}.\nСтоматологическая клиника: {Клиника}.\nВрач: {Врач}.",
    "fields": [
      {
        "name": "Начало периода",
        "type": "date",
        "required": true
      },
      {
        "name": "Конец периода",
        "type": "date",
        "required": true
      },
      {
        "name": "Количество посещений",
        "type": "integer",
        "required": true
      },
      {
        "name": "Выполненные работы",
        "type": "text",
        "required": true
      },
      {
        "name": "Клиника",
        "type": "text",
        "required": true
      },
      {
        "name": "Врач",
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
