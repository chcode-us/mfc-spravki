"use strict";
const key = "mfc-spravki:v1";
const groups = ["Общие", "Медицина", "МВД"];
const roles = { operator: "Сотрудник", admin: "Администратор", registrar: "Регистратура" };
const types = {
  text: "Текст",
  number: "Сумма",
  integer: "Целое число",
  date: "Дата",
  time: "Время",
  select: "Список",
  table: "Таблица",
};
const special = ["Заявитель", "Дата выдачи", "Сотрудник", "Номер справки", "Должность", "Окно"];
const uid = () => crypto.randomUUID();
const day = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
    "-",
  );
const dateRU = (s) => s.split("-").reverse().join(".");
const norm = (s) => s.toLowerCase().replaceAll("ё", "е").trim();
let db, me;
function ensure(test, message = "Некорректный формат данных") {
  if (!test) throw new Error(message);
}
function createRecord(template, applicant, date, values, signature = "paper") {
  const id = "не присвоен";
  const { name, job, desk, id: staff } = me;
  return {
    id,
    created: new Date().toISOString(),
    applicant,
    date,
    values,
    template,
    office: db.offices[groups.indexOf(template.group)],
    staff,
    name,
    job,
    desk,
    status: "Выдана",
    signature: signature === "online" ? "online" : "paper",
  };
}
function validateTemplate(t) {
  const labels = t.fields.map((f) => f.name);
  ensure(new Set(labels).size === labels.length, "Названия полей должны быть уникальны");
  for (const f of t.fields) {
    ensure(
      f.name && !/[{}]/.test(f.name) && !special.includes(f.name),
      "Проверьте название поля «" + f.name + "»",
    );
    ensure(Object.hasOwn(types, f.type));
    if (["table", "select"].includes(f.type))
      ensure(
        f.options.length >= 2 && f.options.every((s) => s.trim()),
        "Укажите минимум два варианта или столбца для поля «" + f.name + "»",
      );
  }
  const tags = [...t.body.matchAll(/{([^{}]+)}/g)].map((m) => m[1]);
  ensure(!/[{}]/.test(t.body.replace(/{[^{}]+}/g, "")), "Проверьте фигурные скобки в тексте");
  for (const tag of tags) ensure([...labels, ...special].includes(tag), "Неизвестное поле в тексте — " + tag);
  for (const tag of ["Заявитель", ...labels]) ensure(tags.includes(tag), "Вставьте в текст {" + tag + "}");
}
function parseRecords(source) {
  const data = JSON.parse(source);
  const string = (v) => typeof v === "string" && v.length < 50000;
  const strings = (o, names) => names.every((k) => string(o[k]));
  const date = (v) =>
    string(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(v).toISOString().slice(0, 10) === v;
  ensure(data.format === "mfc-archive-1" && Array.isArray(data.records));
  for (const r of data.records) {
    const t = r.template;
    ensure(r.signature === undefined || ["online", "paper"].includes(r.signature));
    ensure(
      r.checksum === undefined || (typeof r.checksum === "string" && /^[a-zA-Z0-9_-]{43}$/.test(r.checksum)),
    );
    ensure(
      strings(r, ["id", "created", "applicant", "staff", "name", "job", "desk", "status"]) &&
        r.applicant.trim() &&
        date(r.date) &&
        new Date(r.created).toISOString() === r.created,
    );
    ensure(/^[\p{L}\d._-]{1,80}$/u.test(r.id) && ["Выдана", "Аннулирована"].includes(r.status));
    ensure(r.revocationReason === undefined || (string(r.revocationReason) && r.revocationReason.length <= 1000));
    ensure(r.printedAt === undefined || (string(r.printedAt) && !Number.isNaN(Date.parse(r.printedAt))));
    ensure(r.printCount === undefined || (Number.isSafeInteger(r.printCount) && r.printCount >= 0));
    ensure(
      strings(r.office, ["name", "address", "contacts", "details", "post", "head"]) &&
        strings(t, ["num", "code", "group", "body", "title", "id"]) &&
        groups.includes(t.group),
    );
    ensure(Array.isArray(t.fields) && Array.isArray(r.values) && t.fields.length === r.values.length);
    t.fields.forEach((f, i) => {
      const v = r.values[i];
      ensure(strings(f, ["name", "type"]) && typeof f.required === "boolean");
      if (["table", "select"].includes(f.type)) ensure(Array.isArray(f.options) && f.options.every(string));
      if (f.type === "table")
        ensure(
          Array.isArray(v) &&
            v.every((row) => Array.isArray(row) && row.length === f.options.length && row.every(string)),
        );
      else ensure(string(v) && (!f.required || v) && (!v || f.type !== "date" || date(v)));
    });
    validateTemplate(t);
  }
  return data.records;
}
