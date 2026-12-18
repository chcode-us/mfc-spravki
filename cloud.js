"use strict";
const endpoint = "https://lffetyshtimphkpichjc.supabase.co";
const apiKey = "sb_publishable_2Y8M0ZYvoD9ZueQB4IQy2A_mvgSxIrx";
const staffEmail = (login) => login.trim().toLowerCase() + "@staff.example.com";
const sessionKey = "mfc-spravki:session:v1";
const idleLimit = 15 * 60 * 1000;
let lastSessionSave = 0;
function savedSession() {
  try { return JSON.parse(sessionStorage.getItem(sessionKey)); } catch { return null; }
}
function persistSession() {
  if (!session || !me) return;
  try {
    sessionStorage.setItem(sessionKey, JSON.stringify({ auth: session, lastActive, screen: page }));
    lastSessionSave = Date.now();
  } catch { /* Вход продолжает работать, если хранилище вкладки недоступно. */ }
}
let session = null,
  refreshPending = null,
  writing = 0;
const messages = {
  manual_linking_disabled: "Администратору нужно включить привязку аккаунтов в настройках входа.",
  identity_already_exists: "Этот аккаунт уже привязан к другому профилю.",
  device_denied: "Вход не подтверждён. Проверьте код. После нескольких попыток подождите 10 минут или войдите с паролем.",
  MFC_DENIED: "Нет доступа. Обратитесь к администратору.",
  MFC_MFA_REQUIRED: "Подтвердите вход кодом из аутентификатора.",
  mfa_verification_failed: "Код не подошёл. Введите текущий код из приложения.",
  mfa_challenge_expired: "Время подтверждения истекло. Введите новый код.",
  mfa_factor_not_found: "Аутентификатор не найден. Обновите настройки защиты.",
  mfa_totp_enroll_not_enabled: "Подключение аутентификатора пока недоступно. Обратитесь к владельцу системы.",
  insufficient_aal: "Для этого действия подтвердите вход кодом аутентификатора.",
  MFC_MAINTENANCE: "Ведутся технические работы. Доступен архив документов.",
  MFC_QUEUE_EMPTY: "Очередь пуста. Обновите список талонов.",
  MFC_INPUT: "Проверьте поля и формат данных.",
  MFC_CONFLICT: "Запись уже изменена. Откройте её заново.",
  MFC_TEMPLATE: "Шаблон изменён. Откройте черновик заново и проверьте поля.",
  password: "Пароль должен содержать от 12 символов до 72 байт.",
  profile: "Проверьте ФИО, должность и логин.",
  login: "Логин занят или пароль не соответствует требованиям.",
  cleanup: "Доступ закрыт. Проверьте удаление учётной записи в Supabase Auth.",
  conflict: "Данные изменились. Обновите список сотрудников.",
  restore: "Перенос не выполнен. Проверьте копию и совпадения логинов. Существующие данные сохранены.",
};
async function request(path, data, token, method = "POST") {
  let response;
  try {
    response = await fetch(endpoint + path, {
      method,
      headers: {
        apikey: apiKey,
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(20000),
      cache: "no-store",
    });
  } catch {
    throw Error("Нет связи с общей базой. Проверьте сеть и повторите действие.");
  }
  const value = await response.json().catch(() => null);
  if (response.ok) return value;
  const code = value?.error_code || value?.message || value?.error;
  const err = Error(
    messages[code] ||
      (response.status === 429
        ? "Слишком много запросов. Повторите позже."
        : path.includes("grant_type=pkce")
          ? "Google не подтвердил вход. Повторите попытку."
        : path.includes("/token?")
          ? "Неверный логин или пароль."
          : response.status === 401 || response.status === 403
            ? "Сеанс истёк или нет доступа."
            : "Запрос не выполнен. Проверьте данные и повторите попытку."),
  );
  err.invalid = code === "MFC_DENIED" || response.status === 401 || (path.includes("grant_type=refresh_token") && response.status === 400);
  err.mfaRequired = code === "MFC_MFA_REQUIRED";
  throw err;
}
const authorize = (login, password) =>
  request("/auth/v1/token?grant_type=password", { email: staffEmail(login), password });
async function access() {
  const prior = session;
  ensure(prior, "Войдите заново.");
  if (prior.expires_at * 1000 > Date.now() + 90000) return prior.access_token;
  if (!refreshPending)
    refreshPending = request("/auth/v1/token?grant_type=refresh_token", {
      refresh_token: prior.refresh_token,
    })
      .then((next) => {
        ensure(session === prior);
        session = normalizedSession(next);
        persistSession();
        return next.access_token;
      })
      .catch((err) => {
        if (session === prior && err.invalid) expire();
        throw err;
      })
      .finally(() => (refreshPending = null));
  return refreshPending;
}
function endSession() {
  const departing = session;
  forgetMfa();
  session = null;
  try { sessionStorage.removeItem(sessionKey); } catch { /* Хранилище может быть отключено. */ }
  me = null;
  db = null;
  personalData = {};
  clearTimeout(saveTimer);
  pendingDraft = null;
  if (departing) request("/auth/v1/logout?scope=local", {}, departing.access_token).catch(() => {});
}
function expire() {
  endSession();
  login();
  notify("Права изменились или сеанс истёк. Войдите заново.", true);
}
async function rpc(name, params = {}) {
  const token = await access();
  try {
    const result = await request("/rest/v1/rpc/mfc_" + name, params, token);
    ensure(session?.access_token === token, "Войдите заново.");
    return result;
  } catch (error) {
    if (error.mfaRequired && me && session?.access_token === token) await requireMfa({ screen: page }, true);
    if (error.invalid && me && session?.access_token === token) expire();
    throw error;
  }
}
let readSerial = 0;
async function syncData() {
  const serial = ++readSerial;
  const next = await rpc("read");
  if (serial !== readSerial) return;
  const user = next.users.find((u) => u.id === next.me);
  ensure(user && !user.blocked, "Вход запрещён");
  if (me && me.role !== user.role) {
    expire();
    throw Error("Роль изменилась. Войдите заново.");
  }
  if (!me || (!activeDraft && !pendingWrites && !pendingDraft)) personalData = next.personal;
  delete next.personal;
  archiveOnly = next.archiveOnly !== false;
  db = next;
  me = user;
}
async function write(op, p) {
  writing++;
  try {
    const result = await rpc("write", { op, p });
    await syncData();
    return result;
  } finally {
    writing--;
  }
}
async function manageStaff(action, id, details = {}, password) {
  writing++;
  try {
    await request("/functions/v1/mfc-staff", { action, id, details, password }, await access());
    await syncData();
  } finally {
    writing--;
  }
}
async function changeConfig(type, mutate) {
  const next = { [type]: structuredClone(db[type]) };
  mutate(next);
  await write(type, { version: db.configRev, data: next[type] });
}
let personalData = {},
  pendingWrites = 0,
  queue = Promise.resolve(),
  saveTimer,
  pendingDraft;
const personal = (key, fallback) => personalData[key] ?? fallback;
function remember(key, value, prior = personalData[key]?.updated) {
  const owner = me;
  const prev = personalData[key];
  if (value === null) delete personalData[key];
  else personalData[key] = value;
  pendingWrites++;
  const job = queue
    .then(async () => {
      if (me?.id !== owner.id) return;
      const ok = await rpc("personal", { k: key, v: value, previous: prior == null ? null : String(prior) });
      ensure(ok, "Черновик изменён на другом устройстве. Обновите список.");
    })
    .catch((err) => {
      if (me?.id === owner.id && personalData[key] === (value ?? undefined)) {
        if (prev === undefined) delete personalData[key];
        else personalData[key] = prev;
      }
      throw err;
    })
    .finally(() => pendingWrites--);
  queue = job.catch(report);
  return job;
}
function flushDraft() {
  clearTimeout(saveTimer);
  const job = pendingDraft;
  if (!job) return queue;
  pendingDraft = null;
  const { draft, prior } = job;
  const save = remember("draft:" + draft.id, draft, prior)
    .then(() => {
      if (activeDraft === draft && $("#saved")) {
        draftFailed = false;
        $("#saved").textContent = "Сохранено в базе · " + timeRU(draft.updated);
      }
    })
    .catch((error) => {
      if (me && activeDraft === draft) {
        draftFailed = true;
        $("#saved").textContent = "Не сохранено · повторите сохранение";
        activeDraft = { ...draft, id: uid(), updated: null };
      }
      throw error;
    });
  save.catch(() => {});
  return save;
}
async function reloadData() {
  await flushDraft();
  await syncData();
  if (!me) return;
  const archiveOpen = $("#archive") && !$("#preview");
  if (archiveOpen) {
    refreshArchiveOptions();
    renderArchive();
  }
  else if (!modal.open && !$("#issue") && !$("#template") && !$("#offices") && !$("#preview")) navigate(page);
}
let polling = false;
async function poll() {
  if (!me || writing || polling || document.hidden) return;
  polling = true;
  try {
    const info = await rpc("read", { scope: "version" });
    if (!me || writing) return;
    if ((info.archiveOnly !== false) !== archiveOnly) {
      await flushDraft();
      await syncData();
      navigate(page);
      return;
    }
    if ($("#ticket-list") && !modal.open) await refreshTickets();
    if (info.role !== me.role) {
      expire();
      return;
    }
    if (
      info.rev !== db.rev &&
      !modal.open &&
      !$("#issue") &&
      !$("#template") &&
      !$("#offices") &&
      !$("#preview")
    )
      await reloadData();
    const el = $("#connection");
    if (el) el.textContent = "Общий реестр";
  } catch {
    const el = $("#connection");
    if (el) el.textContent = "Нет связи с базой";
  } finally {
    polling = false;
  }
}
setInterval(poll, 20000);
window.addEventListener("focus", poll);
window.addEventListener("beforeunload", (ev) => {
  if (pendingDraft || pendingWrites || writing) {
    ev.preventDefault();
    ev.returnValue = "";
  }
});
async function journal() {
  const items = await rpc("read", { scope: "audit" });
  const names = {
    "prepare-print": "Подготовка печати / PDF",
    printed: "Подтверждена печать / PDF",
    backup: "Резервная копия базы",
    "restore-database": "Восстановление базы",
    issue: "Выдача",
    import: "Импорт",
    delete: "Удаление",
    revoke: "Аннулирование",
    restore: "Восстановление",
    templates: "Шаблоны",
    offices: "Реквизиты",
    add: "Новый сотрудник",
    edit: "Правка профиля",
    block: "Блокировка",
    unblock: "Разблокировка",
    remove: "Удаление профиля",
  };
  show(
    "Журнал действий",
    '<p>Последние 100 операций в общем реестре</p><div class="table-wrap scroll"><table><thead><tr><th>Дата и время</th><th>Сотрудник</th><th>Действие</th><th>Объект</th></tr></thead><tbody>' +
      items
        .map(
          (x) =>
            `<tr><td>${new Date(x.ts).toLocaleString("ru-RU")}</td><td>${e(x.name)}</td><td>${e(names[x.action] || x.action)}</td><td>${e(db.users.find((u) => u.id === x.target)?.name || x.target || "—")}${x.details?.reason ? '<small>' + e(x.details.reason) + '</small>' : ""}${x.details?.mode ? '<small>Формат: ' + e(x.details.mode) + '</small>' : ""}</td></tr>`,
        )
        .join("") +
      "</tbody></table></div>",
    true,
  );
}
async function migrateLocal() {
  ensure(admin());
  const raw = localStorage.getItem(key);
  ensure(raw, "В этом браузере нет прежней локальной базы.");
  // Сохраняем исходную строку без преобразования; ключ v1 никогда не удаляется.
  try { if (!localStorage.getItem(key + "-original")) localStorage.setItem(key + "-original", raw); } catch { /* оригинал остаётся в ключе v1 */ }
  const original = JSON.parse(raw);
  const browserStorage = {};
  const items = [];
  for (let i = 0; i < localStorage.length; i++) {
    const name = localStorage.key(i);
    if (!name.startsWith(key + ":")) continue;
    browserStorage[name] = localStorage.getItem(name);
    for (const user of original.users || []) {
      const prefix = key + ":" + user.id + ":";
      if (name.startsWith(prefix)) {
        try { items.push({ owner: user.id, item: name.slice(prefix.length), value: JSON.parse(browserStorage[name]) }); } catch { /* исходная строка включена в копию */ }
      }
    }
  }
  downloadData("МФЦ-локальный-оригинал-" + day() + ".json", { format: "mfc-local-original-1", original, browserStorage });
  await importDatabaseFile(new Blob([JSON.stringify({ format: "mfc-database-2", records: original.records || [], users: original.users || [], templates: original.templates || [], offices: original.offices || [], personal: items, legacy: true })]));
}
