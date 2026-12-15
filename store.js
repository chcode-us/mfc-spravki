"use strict";
const key = "mfc-spravki:v1";
const groups = ["Общие", "Медицина", "МВД"];
const roles = { operator: "Сотрудник", admin: "Администратор" };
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
const initialOffices = [
  [
    "УО МФЦ №673106B",
    "Центральная, д. 14, корп. 2",
    "73",
    "info@mfc673106b.ru",
    "7",
    "Заведующая отделением",
    "Петрова Наталья Викторовна",
  ],
  [
    "МФЦ Медицина №673106MED",
    "Медицинская, д. 3",
    "74",
    "med@mfc673106med.ru",
    "8",
    "Руководитель медицинского отделения",
    "Соколов Дмитрий Александрович",
  ],
  [
    "МФЦ МВД №673106MBD",
    "Полицейская, д. 1",
    "75",
    "mvd@mfc673106mbd.ru",
    "9",
    "Начальник отделения МФЦ МВД",
    "Громов Игорь Сергеевич",
  ],
].map(([name, street, tel, email, n, post, head]) => ({
  name,
  address: "г. Новогорск, ул. " + street,
  contacts: "+7 (800) 555-06-" + tel + "  ·  " + email,
  details: "ИНН 770123456" + n + "  ·  ОГРН 102770012345" + (Number(n) - 1),
  post,
  head,
}));
const initialUsers = [
  {
    id: "operator",
    salt: "49192ae24f312158fbab921a2431617dace5",
    hash: "pjFhnJOXf4jkWUWcKKH496QF2b/krc528UY1gak/LfM=",
    name: "Иванова Анна Сергеевна",
    role: "operator",
    job: "Специалист МФЦ",
    desk: "04",
    login: "operator",
  },
  {
    id: "admin",
    salt: "fce33f1576d1fd16f38a31d5de69ae60a253",
    hash: "UCjIdTEi8nG7Coqrm6p3qMrKypenbyX9Ir/3h5MrgT0=",
    name: "Смирнов Алексей Игоревич",
    role: "admin",
    job: "Администратор системы",
    desk: "",
    login: "admin",
  },
];
const uid = () => crypto.randomUUID();
const day = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
    "-",
  );
const dateRU = (s) => s.split("-").reverse().join(".");
const norm = (s) => s.toLowerCase().replaceAll("ё", "е").trim();
const read = () => JSON.parse(localStorage.getItem(key));
let db, me;
function ensure(test, message = "Некорректный формат данных") {
  if (!test) throw new Error(message);
}
async function hash(password, salt) {
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const value = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(salt), iterations: 210000 },
    material,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(value)));
}
async function credentials(password) {
  const salt = uid();
  return { salt, hash: await hash(password, salt) };
}
async function init() {
  // Старый идентификатор сеанса больше не даёт доступа к кабинету.
  sessionStorage.removeItem(key);
  me = null;
  const load = () => {
    db = read();
    if (!db) {
      db = { templates: catalog, offices: initialOffices, users: initialUsers, records: [], rev: uid() };
    } else {
      if (!db.users.some((u) => Object.hasOwn(u, "quick"))) return;
      for (const user of db.users) {
        const original = initialUsers.find((item) => item.id === user.id);
        // Старый редактор отключал этот флаг при любом изменении учётной записи.
        if (original && user.quick === true) {
          user.salt = original.salt;
          user.hash = original.hash;
        }
        delete user.quick;
      }
      db.rev = uid();
    }
    localStorage.setItem(key, JSON.stringify(db));
  };
  return navigator.locks ? navigator.locks.request(key, load) : load();
}
async function change(role, mutate) {
  const commit = () => {
    const next = read();
    ensure(next?.rev === db.rev, "Данные изменились в другой вкладке. Обновите страницу.");
    const actor = next.users.find((u) => u.id === me?.id && !u.blocked);
    ensure(actor && (!role || actor.role === role), "Нет прав на это действие");
    mutate(next);
    next.rev = uid();
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      throw Error("Не удалось сохранить данные. Проверьте свободное место в браузере.");
    }
    db = next;
    me = next.users.find((u) => u.id === actor.id);
  };
  return navigator.locks ? navigator.locks.request(key, commit) : commit();
}
function createRecord(template, applicant, date, values, signature = "paper") {
  const prefix = template.num.replace(/^МФЦ-/u, "");
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let id;
  do {
    const suffix = Array.from(crypto.getRandomValues(new Uint8Array(8)), (n) => alphabet[n & 31]).join("");
    id = prefix + "-" + date.slice(2, 4) + "-" + suffix;
  } while (db.records.some((r) => r.id === id));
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
    ensure(
      strings(r.office, Object.keys(initialOffices[0])) &&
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
