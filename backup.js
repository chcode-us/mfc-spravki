"use strict";

function downloadData(filename, value) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" }));
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
async function exportDatabase() {
  ensure(admin());
  await busyTask("Создаём резервную копию базы…", async () => {
    const snapshot = await rpc("backup");
    snapshot.release = release;
    downloadData("МФЦ-база-" + day() + ".json", snapshot);
  });
  notify("Резервная копия базы скачана");
}
function validateDatabase(source) {
  let value = JSON.parse(source);
  if (value.format === "mfc-local-original-1") {
    const items = [];
    for (const [name, raw] of Object.entries(value.browserStorage || {})) {
      for (const user of value.original.users || []) {
        const prefix = key + ":" + user.id + ":";
        if (name.startsWith(prefix)) {
          try { items.push({ owner:user.id, item:name.slice(prefix.length), value:JSON.parse(raw) }); } catch { /* исходная строка остаётся в файле */ }
        }
      }
    }
    value = { ...value.original, personal:items, format: "mfc-database-2", legacy: true };
  }
  ensure(value.format === "mfc-database-2", "Неизвестный формат резервной копии");
  for (const name of ["users", "templates", "offices", "records"]) ensure(Array.isArray(value[name]), "В копии отсутствует раздел «" + name + "»");
  const records = parseRecords(JSON.stringify({ format: "mfc-archive-1", records: value.records }));
  const string = (x, max = 240) => typeof x === "string" && x.length <= max;
  const users = value.users.map((u) => {
    ensure(string(u.id) && /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,39}$/.test(u.login) && ["admin", "operator", "registrar"].includes(u.role) && [u.name, u.job, u.desk ?? ""].every((x) => string(x)) && u.name.trim() && u.job.trim(), "Некорректный профиль сотрудника");
    return { id: u.id, login: u.login.toLowerCase(), name: u.name, job: u.job, desk: u.desk || "", role: u.role, blocked: !!u.blocked };
  });
  ensure(new Set(users.map((u) => u.id)).size === users.length && new Set(users.map((u) => u.login)).size === users.length, "Повторяющиеся сотрудники в копии");
  for (const t of value.templates) {
    ensure([t.id, t.num, t.code, t.title, t.group].every((x) => string(x) && x.trim()) && groups.includes(t.group) && Array.isArray(t.fields) && string(t.body, 20000), "Некорректный шаблон");
    validateTemplate(t);
  }
  ensure(value.offices.length === 0 || (value.offices.length === 3 && value.offices.every((o) => ["name", "address", "contacts", "details", "post", "head"].every((k) => string(o[k], 2000)))), "Некорректные реквизиты отделений");
  for (const r of records) ensure(r.token === undefined || /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(r.token), "Некорректный код сверки");
  const personal = Array.isArray(value.personal) ? value.personal : [];
  ensure(personal.length <= 20000, "Слишком много личных настроек");
  for (const item of personal) {
    ensure(item && string(item.owner) && string(item.item) && JSON.stringify(item.value)?.length <= 524288, "Некорректные личные настройки");
    if (["favorites", "pins"].includes(item.item)) ensure(Array.isArray(item.value) && item.value.every((x) => string(x)), "Повреждён список избранного или закреплённых документов");
    else if (["compact", "portalTable"].includes(item.item)) ensure(typeof item.value === "boolean", "Повреждены настройки отображения");
    else if (/^draft:[a-f0-9-]{36}$/.test(item.item)) {
      const d = item.value;
      ensure(d && d.id === item.item.slice(6) && string(d.templateId) && string(d.applicant) && string(d.date) && Array.isArray(d.fields) && Array.isArray(d.values) && d.fields.length === d.values.length && typeof d.updated === "number", "Повреждён черновик");
    }
  }
  const tickets = value.tickets ?? [];
  ensure(Array.isArray(tickets) && tickets.every(t => t && Object.hasOwn(ticketLabels,t.status) && Number.isInteger(t.number) && t.number > 0 && ticketPurposes.includes(t.purpose)), "Повреждён реестр талонов");
  return { format: "mfc-database-2", tickets, users, templates: value.templates, offices: value.offices, records, personal, audit: Array.isArray(value.audit) ? value.audit : [], legacy: !!value.legacy };
}
async function importDatabaseFile(file) {
  ensure(admin(), "Импорт доступен администратору");
  ensure(file.size <= 10 * 1024 * 1024, "Выберите JSON размером до 10 МБ");
  const raw = await file.text();
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw Error("Не удалось прочитать JSON"); }
  if (parsed.format === "mfc-archive-1") return importJSON(file);
  let data;
  try { data = validateDatabase(raw); } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw Error("Структура резервной копии повреждена. Исходные данные не изменены.");
    throw error;
  }
  const newUsers = data.users.filter((u) => !db.users.some((x) => norm(x.login) === norm(u.login))).length;
  show("Перенос полной базы", `<p>Будут добавлены отсутствующие записи. Существующие справки, пароли и профили сохранятся. Шаблоны с совпадающим номером, кодом или ID будут пропущены.</p>
    <div class="backup-summary">${[["Справки", data.records.length], ["Талоны", data.tickets.length], ["Шаблоны", data.templates.length], ["Профили", data.users.length], ["Новые учётные записи", newUsers], ["Личные настройки / черновики", data.personal.length], ["События журнала", data.audit.length]].map(([label, total]) => '<div>' + e(label) + '<strong>' + total + '</strong></div>').join("")}</div>
    <p class="backup-note">Пароли и сеансы не входят в перенос. Новые учётные записи будут заблокированы; администратор задаст им пароль и откроет доступ в разделе «Сотрудники». Старые номера, даты, содержимое бланков и QR сохраняются. Исходная локальная база остаётся в браузере.</p>
    <label class="inline"><input id="restore-offices" type="checkbox" ${db.templates.length ? "" : "checked"} ${data.offices.length !== 3 ? "disabled" : ""}>Заменить текущие реквизиты отделений реквизитами из копии</label>
    <div class="actions bottom">${btn("close", "Отмена")}${btn("restore-database", "Добавить данные", "upload", "primary")}</div>`, true);
  pendingDatabaseImport = data;
}
let pendingDatabaseImport = null;
async function backupAction(action) {
  if (action === "backup") {
    ensure(admin());
    show("Резервное копирование", `<p>Полная копия включает талоны и все справки независимо от фильтров, профили пользователей, шаблоны, реквизиты, черновики, личные настройки и журнал действий.</p><p class="backup-note">Файл содержит данные реестра. Храните его в закрытом месте. Пароли Supabase Auth и активные сеансы в копию не входят.</p><div class="actions bottom">${btn("close", "Закрыть")}${btn("backup-download", "Скачать полную базу JSON", "download", "primary")}</div>`);
    return true;
  }
  if (action === "backup-download") { modal.close(); await exportDatabase(); return true; }
  if (action === "restore-database") {
    ensure(admin() && pendingDatabaseImport);
    const data = { ...pendingDatabaseImport, restoreOffices: !!$("#restore-offices")?.checked };
    modal.close();
    await busyTask("Переносим базу данных…", async () => {
      const result = await request("/functions/v1/mfc-staff", { action: "restore", data }, await access());
      await syncData();
      pendingDatabaseImport = null;
      archive();
      notify(`Добавлено: справок — ${result.records}, шаблонов — ${result.templates}, сотрудников — ${result.users}. Совпадения сохранены без замены.`);
    });
    return true;
  }
  return false;
}
