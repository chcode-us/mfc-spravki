"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => Array.from(document.querySelectorAll(s));
const app = $("#app"),
  modal = $("#modal");
const e = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (x) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[x],
  );
const icon = (name, size = 20) =>
  name
    ? `<svg width="${size}" height="${size}" class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
    : "";
const btn = (action, title, ico = "", style = "", id = "") =>
  `<button type="button" class="${style}" data-action="${action}" data-id="${e(id)}">${icon(ico)}${e(title)}</button>`;
const ib = (action, title, ico, id) =>
  `<button type="button" class="ib" data-action="${action}" data-id="${e(id)}" aria-label="${e(title)}" title="${e(title)}">${icon(ico)}</button>`;
const logo = '<div class="logo"><img width="42" src="./assets/mark.svg" alt="">МФЦ</div>';
const brand = (archive = false) => archive
  ? '<img class="brand archive-brand" src="./assets/archive-brand.png" width="216" height="72" alt="МоиДокументы">'
  : '<img class="brand" src="./assets/mfc-brand.png" width="144" height="48" alt="МФЦ">';
const options = (pairs, v) =>
  pairs
    .map((p) => {
      let [k, label] = Array.isArray(p) ? p : [p, p];
      return `<option value="${e(k)}" ${v === k ? "selected" : ""}>${e(label)}</option>`;
    })
    .join("");
const field = (label, name, value = "", type = "text", extra = "required", placeholder = "") =>
  `<label>${e(label)}${extra.includes("required") ? "<b> *</b>" : ""}<input name="${name}" type="${type}" value="${e(value)}" placeholder="${e(placeholder)}" ${extra.includes("maxlength=") ? "" : "maxlength=240"} ${extra}></label>`;
const select = (label, name, items, v = "", extra = "required") =>
  `<label>${e(label)}${extra.includes("required") ? "<b> *</b>" : ""}<select name="${name}" ${extra}>${options(items, v)}</select></label>`;
const submit = (text, ico = "check") => `<button class="primary" type="submit">${icon(ico)}${text}</button>`;
const heading = (title, desc, buttons = "") =>
  `<div class="heading"><div><h1>${e(title)}</h1><p>${e(desc)}</p></div><div class="actions">${buttons}</div></div>`;
const empty = (text, desc = "") =>
  `<div class="empty">${icon("inbox", 36)}<h3>${e(text)}</h3><p>${e(desc)}</p></div>`;
const admin = () => me?.role === "admin";
let page,
  group = "",
  count = 12,
  current,
  editing,
  confirmAction,
  timer;
function notify(msg, error = false) {
  const el = $("#notice");
  el.className = error ? "error" : "ok";
  el.setAttribute("role", error ? "alert" : "status");
  el.innerHTML = icon(error ? "circle-alert" : "circle-check", 20) + e(msg);
  clearTimeout(timer);
  timer = setTimeout(() => (el.className = ""), 4200);
}
function show(title, html, wide = false) {
  modal.className = wide ? "wide" : "";
  modal.setAttribute("aria-labelledby", "modal-title");
  modal.innerHTML = `<div class="heading"><h2 id="modal-title">${e(title)}</h2>${ib("close", "Закрыть", "x")}</div>` + html;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  animateContent(modal);
}
function confirmBox(title, body, ok, action) {
  confirmAction = action;
  show(
    title,
    `<p>${e(body)}</p><div class="actions bottom">${btn("close", "Отмена")}${btn("confirm", ok, "", "primary")}</div>`,
  );
}
function login() {
  modal.close();
  modal.replaceChildren();
  current = editing = confirmAction = activeDraft = lastQuery = null;
  pendingDatabaseImport = previewRecord = null;
  printMode = "a4";
  clearTimeout(reservationTimer);
  reservationSerial++;
  draftFailed = false;
  $("#notice").className = "";
  $("#notice").textContent = "";
  document.title = "Вход в систему · МФЦ";
  app.innerHTML = `<main class="login">
 <div class="login-bar"><div class="wrap">${brand()}${btn("help", "Помощь", "circle-help", "plain")}</div></div><section class="cover"><div class="intro"><h1>Документы<br> и услуги</h1><p>Рабочее место сотрудника МФЦ</p></div></section>
 <section class="access">
 <div class="signin"><h2>Вход для сотрудников</h2><div class="login-choice" role="group" aria-label="Способ входа">
 <button type="button" data-action="choose-login" data-id="password" aria-controls="login">${icon("key-round",22)}<span>По паролю<small>Логин сотрудника</small></span></button>
 <button type="button" data-action="choose-login" data-id="code" aria-controls="device-panel">${icon("lock-keyhole",22)}<span>По коду<small>Аутентификатор</small></span></button></div>
 <div id="service-notice"></div><form id="login">
 <label>Логин<span class="with-icon">${icon("user-round", 20)}<input name="login" required autocomplete="username" placeholder="Введите логин" value="${e(localStorage.getItem(key + "-login"))}"></span></label>
 <label>Пароль<span class="with-icon">${icon("lock-keyhole", 20)}<input id="pass" type="password" name="password" required autocomplete="current-password" placeholder="Введите пароль">${ib("eye", "Показать пароль", "eye")}</span></label>
 <small id="caps-hint" hidden role="status">Включён Caps Lock</small>
 <label class="inline"><input name="remember" type="checkbox" ${localStorage.getItem(key + "-login") ? "checked" : ""}>Запомнить логин</label>
 <button class="primary" type="submit">Войти ${icon("arrow-right", 20)}</button>
 </form>
 <div id="device-panel" hidden></div>${googleButton()}</div><div class="footnote">${icon("hard-drive", 16)}Общий реестр <span>·</span> Версия ${release}</div></section></main>`;
  refreshLoginNotice();
  checkGoogle($(".signin .google-entry"));
  chooseLogin(trustedBrowser() ? "code" : "password", false);
  const pass = $("#pass");
  const hint = $("#caps-hint");
  const updateCaps = event => { hint.hidden = !event.getModifierState("CapsLock"); };
  pass.addEventListener("keydown", updateCaps);
  pass.addEventListener("keyup", updateCaps);
  pass.addEventListener("blur", () => { hint.hidden = true; });
}
const screens = {
  queue: ["Электронная очередь", "users-round", queuePage],
  reception: ["Регистратура", "file-plus-2", queuePage],
  paused: ["Регистратура", "file-clock", () => { $("#main").innerHTML = heading("Регистратура временно закрыта","Выдача талонов возобновится после технических работ."); }],
  issue: ["Оформление", "file-plus-2", catalogPage],
  drafts: ["Черновики", "file-clock", draftsPage],
  archive: ["МоиДокументы", "folder-open", archive],
  stats: ["Статистика", "chart-column", stats],
  users: ["Сотрудники", "users-round", usersPage],
  templates: ["Шаблоны", "files", catalogPage],
  offices: ["Настройки", "settings", offices],
};
function navigate(to) {
  modal.close();
  if (!me) return login();
  const tabs = archiveOnly ? (me.role === "registrar" ? ["paused"] : ["archive"]) : me.role === "registrar" ? ["reception"] : admin()
    ? ["stats", "queue", "archive", "templates", "users", "offices"]
    : ["issue", "queue", "drafts", "archive"];
  page = tabs.includes(to) ? to : tabs[0];
  current = activeDraft = lastQuery = null;
  draftFailed = false;
  group = "";
  count = 12;
  document.title = screens[page][0] + " · МФЦ";
  app.innerHTML = `<header><div class="wrap">${brand(page === "archive")}<nav>${tabs.map((k) => btn("nav", screens[k][0], screens[k][1], page === k ? "active" : "", k)).join("")}</nav>
 <div class="identity"><button class="profile" data-action="profile" title="Моя учётная запись и смена пароля"><span class="avatar">${e(
   me.name
     .split(" ")
     .slice(0, 2)
     .map((s) => s[0])
     .join(""),
 )}</span><span><strong>${e(me.name.split(" ").slice(0, 2).join(" "))}</strong><small>${roles[me.role]}${me.desk ? " · Окно " + e(me.desk) : ""}</small></span>${icon("chevron-down", 15)}</button>${ib("exit", "Выйти из системы", "log-out")}</div></div></header>
 ${archiveOnly ? '<div class="wrap maintenance-note" role="note"><strong>Технические работы</strong><span>Открыт архив «МоиДокументы».</span></div>' : ""}<main id="main" class="wrap"></main><footer class="wrap"><span>${icon("hard-drive", 16)}<span id="connection">Общий реестр</span> · Версия ${release}</span>${btn("help", "Помощь", "circle-help", "plain")}</footer>`;
  screens[page][2]();
  persistSession();
  animateContent();
  window.scrollTo(0, 0);
}
function help() {
  show(
    "Помощь",
    `<h3>Вход в систему</h3><p>Используйте логин и пароль от администратора. Перезагрузка страницы сохраняет вход в открытой вкладке. Для смены пользователя нажмите значок выхода в верхнем меню. После закрытия вкладки или 15 минут бездействия войдите заново.</p>
 <h3>Оформление и печать</h3><p>Найдите справку по номеру, названию или коду. Заполните обязательные поля и нажмите «Оформить справку». Номер резервируется при заполнении. Перед печатью выберите полный A4, половину A4 или отдельный A5. Для PDF выберите «Сохранить как PDF» в окне печати, масштаб 100%, без колонтитулов. После закрытия диалога подтвердите успешную печать или сохранение файла. Отмена печати не меняет статус.</p>
 <h3>Рабочее место</h3><p>Нажмите звёздочку на карточке для добавления в избранное. Черновики сохраняются во время ввода. Для смены пароля нажмите на своё имя. После 15 минут бездействия потребуется повторный вход.</p>
 <p>Клавиша / переводит курсор в поиск. Ctrl + S сохраняет черновик. Esc закрывает просмотр или возвращает к каталогу.</p>
 <h3>МоиДокументы и QR-код</h3><p>Для сверки откройте «Проверить QR» и загрузите фото кода или вставьте ссылку. По случайному коду система покажет статус в общей базе. Доступ к бланку требует входа. Сравните текст с реестром. Онлайн-отметка не заменяет электронную подпись.</p>
<h3>Хранение данных</h3><p>Учётные записи, справки, настройки и личные черновики хранятся в Supabase. Дождитесь сохранения перед закрытием окна. Для импорта обратитесь к администратору.</p>
<p class="warn">Не вводите реальные персональные данные до проверки условий их обработки и размещения.</p>`,
  );
}
const search = (placeholder) =>
  `<span class="with-icon search">${icon("search")}<input type="search" id="search" aria-label="${placeholder}" placeholder="${placeholder}"></span>`;
function searchMatcher(query) {
  const words = norm(query.replaceAll("№", "")).split(/\s+/).filter(Boolean);
  return (...terms) => {
    if (!words.length) return true;
    const text = norm(terms.join(" "));
    return words.every(word => text.includes(word));
  };
}
const more = (n) =>
  n > count ? `<div class="more">${btn("more", "Показать ещё · " + (n - count), "chevron-down")}</div>` : "";
function catalogPage() {
  $("#main").innerHTML = catalogTop();
  renderCatalog();
}
function dentalTemplate(t) {
  return t.group === "Медицина" && (/^(СТ-|ЗУБ-)/i.test(t.code) || /стоматолог|ортодонт|зубн|зуба/i.test(t.title));
}
function renderCatalog() {
  const fav = admin() ? [] : favorites();
  if ($("#num-favorites")) $("#num-favorites").textContent = fav.length;
  $$(".density button").forEach((el) =>
    el.setAttribute("aria-pressed", String((el.dataset.action === "list") === compact())),
  );
  $$(".switches button").forEach((el) => {
    const active = el.dataset.id === group;
    el.classList.toggle("active", active);
    el.setAttribute("aria-pressed", String(active));
  });
  const match = searchMatcher($("#search").value);
  const searchFields = $("#field-search").checked;
  const input = $("#search");
  input.placeholder = searchFields ? "Найти форму по названию поля" : "Найти по названию, номеру или коду формы";
  input.setAttribute("aria-label", input.placeholder);
  const list = db.templates.filter((t) => {
    const dental = dentalTemplate(t);
    if (group === "Избранное" && !fav.includes(t.id)) return false;
    if (group === "Стоматология" && !dental) return false;
    if (groups.includes(group) && group !== t.group) return false;
    if (searchFields) return match(...t.fields.map(f => f.name));
    return match(t.title, t.code, t.num, t.group, dental ? "Стоматология" : "");
  });
  const order = $("#catalog-order").value;
  if (order) list.sort((a,b) => a[order].localeCompare(b[order], "ru", {numeric:true}));
  $("#results").innerHTML =
    `<div class="total">Найдено справок · ${list.length}</div><div class="cards ${compact() ? "compact" : ""}">` +
    list
      .slice(0, count)
      .map((t) => formCard(t, fav.includes(t.id)))
      .join("") +
    "</div>" +
    more(list.length) +
    (list.length
      ? ""
      : group === "Избранное" && !fav.length
        ? empty("В избранном пока нет справок", "Нажмите звёздочку на нужной справке в каталоге")
        : empty("Справки не найдены", "Измените запрос или выберите другую категорию"));
}
function tableRow(f, row = []) {
  return (
    "<tr>" +
    f.options
      .map(
        (title, i) =>
          `<td><input aria-label="${e(title)}" maxlength="180" value="${e(row[i])}" placeholder="${e(title)}"></td>`,
      )
      .join("") +
    "<td>" +
    ib("remove-row", "Удалить строку", "x") +
    "</td></tr>"
  );
}
function inputFor(f, i) {
  const n = "v" + i,
    req = f.required ? "required" : "";
  if (f.type === "select") return select(f.name, n, [["", "Выберите вариант"], ...f.options], "", req);
  if (f.type === "table")
    return `<div class="full"><h3>${e(f.name)}${req ? " <b>*</b>" : ""}</h3><div class="scroll"><table class="entry" id="${n}"><thead><tr>${f.options.map((s) => "<th>" + e(s) + "</th>").join("")}<th></th></tr></thead><tbody>${(f.rows || [[]]).map((r) => tableRow(f, r)).join("")}</tbody></table></div>${btn("row", "Добавить строку", "plus", "plain red", i)}</div>`;
  let attr = "";
  if (["integer", "number"].includes(f.type))
    attr = ' min="0" step="' + (f.type === "integer" ? 1 : 0.01) + '"';
  if (f.type === "date")
    attr = ' min="1800-01-01" max="' + (f.name.startsWith("Дата рождения") ? day() : "2200-12-31") + '"';
  if (["Серия паспорта", "Номер паспорта"].includes(f.name))
    attr =
      ' inputmode="numeric" pattern="[0-9]{' +
      (f.name.startsWith("Серия") ? 4 : 6) +
      '}" title="Укажите ' +
      (f.name.startsWith("Серия") ? "4 цифры серии" : "6 цифр номера") +
      '"';
  return field(f.name, n, "", f.type === "integer" ? "number" : f.type, req + attr);
}
// Не запрашивать сведения, противоречащие выбранному варианту.
const conditions = {
  6: [["Наличие недвижимости", "Имеются", "Объекты недвижимости"]],
  8: [
    ["Семейное положение", "Состоит в зарегистрированном браке", "ФИО супруга"],
    ["Семейное положение", "!В зарегистрированном браке не состоит", "Дата записи", "Номер записи"],
  ],
  11: [["Реакции", "Да", "Описание реакции"]],
  12: [["Заключение", "Выявлены ограничения", "Ограничения"]],
  17: [["Статус учёта", "Снят(а) с учёта", "Причина снятия"]],
  20: [["Цель", "Иное", "Уточнение цели"]],
  21: [["Территория действия", "Ограниченная", "Укажите территорию"]],
  23: [
    ["Действие", "Поставлено на учёт", "Серия СТС", "Номер СТС"],
    ["Действие", "Снято с учёта", "Причина снятия"],
  ],
  24: [["Задолженность", "Имеется", "Сумма задолженности, руб."]],
  27: [["Основание", "Иное", "Иное основание"]],
  28: [["Обременения", "Имеются", "Описание обременений"]],
  33: [["Категория", "Льготная", "Уточнение льготы"]],
  35: [
    ["Тест", "Иной", "Иной тест"],
    ["Результат", "Риск", "Уточнение риска"],
  ],
  36: [["Заключение", "Отклонения", "Выявленные отклонения"]],
  37: [["Работа с компьютером", "С ограничениями", "Ограничения"]],
  38: [
    ["Результат", "Выявлены изменения", "Описание изменений"],
    ["Рекомендации", "Дообследование", "Дообследование"],
  ],
  39: [
    ["Статус", "Состоит на учёте", "Диагноз", "Дата постановки"],
    ["Статус", "Снят(а) с учёта", "Дата снятия", "Причина снятия"],
  ],
  40: [
    ["Пародонт", "Пародонтит", "Стадия"],
    ["Протезирование", "Требуется", "Вид протезирования"],
  ],
  42: [["Назначение", "Медикаментозная терапия", "Терапия"]],
  43: [["Вид реабилитации", "Иное", "Уточнение"]],
  45: [["Госпитализация", "Да", "Учреждение"]],
  46: [
    ["Вид регистрации", "Временная", "Действует до"],
    ["Собственник", "Иное лицо", "Иное лицо"],
  ],
  49: [
    [
      "Результат проверки",
      "Имеет судимость",
      "Сведения о судимости",
      "Статья УК РФ",
      "Дата приговора",
      "Погашена",
    ],
  ],
  50: [["Наличие сейфа", "Имеется", "Марка сейфа"]],
  54: [["Вид ДТП", "Иное", "Описание ДТП"]],
  56: [
    ["Основание", "Иное", "Иное основание"],
    ["Иное гражданство", "Да", "Страна"],
  ],
  59: [["Результат", "Привлекался(ась) к административной ответственности", "Правонарушения"]],
  60: [["Результат", "Установлено ограничение на выезд", "Основание", "Дата окончания", "Орган"]],
  61: [["Статус", "Значится в розыске", "Вид розыска", "Орган", "Дата объявления"]],
  62: [["Вид документа", "Иного процессуального документа", "Иной документ"]],
};
function updateOptions() {
  const { id, fields } = current;
  for (const [name, trigger, ...targets] of conditions[id] || []) {
    const i = fields.findIndex((f) => f.type === "select" && f.name === name);
    if (i < 0 || !fields[i].options.includes(trigger.replace(/^!/, ""))) continue;
    const value = $("#issue [name=v" + i + "]").value;
    const visible = value && (trigger.startsWith("!") ? value !== trigger.slice(1) : value === trigger);
    fields.forEach((f, j) => {
      if (!targets.includes(f.name) || f.required) return;
      const node = $("#issue .grid").children[j + 2];
      node.hidden = !visible;
      node.querySelectorAll("input,select").forEach((el) => {
        el.disabled = !visible;
      });
    });
  }
}
function fill(id) {
  ensure(me && !admin());
  lastQuery = { q: $("#search")?.value || "", group, count, y: window.scrollY,
    order: $("#catalog-order")?.value || "", fields: !!$("#field-search")?.checked };
  activeDraft = { id: uid() };
  draftFailed = false;
  current = db.templates.find((t) => t.id === id);
  const t = current;
  $("#main").innerHTML = `<div class="narrow">${btn("back", "Все справки", "arrow-left", "plain back")}
 ${heading(t.title, t.num + " · " + t.code + " · " + t.group)}
 <form id="issue" class="panel" autocomplete="off">
 <div class="form-meta"><div><button type="button" class="progress-link" data-action="missing" title="К следующему незаполненному полю"><span id="progress"></span>${icon("arrow-right", 15)}</button><progress id="completion" aria-label="Заполнение формы" max="1"></progress></div><div class="save-state">${icon("check-check", 17)}<span id="saved">Автосохранение включено</span></div></div>
 <div class="number-reservation">Уникальный номер справки<strong id="number-preview" aria-live="polite">Резервируем номер…</strong><small>Номер закреплён за этим черновиком. Дата и данные сотрудника подставлены автоматически.</small></div>
 <div class="form-title"><h3>Данные справки</h3>${t.anonymous ? "" : btn("choose-person", "Заявитель из архива", "user-round-search", "plain red")}</div><div class="grid">
 ${field(t.anonymous ? "Внутренний код" : "ФИО заявителя", "applicant", "", "text", 'required minlength="2"', t.anonymous ? "Без указания ФИО" : "Фамилия Имя Отчество")}
 ${field("Дата выдачи", "date", day(), "date", 'required min="1900-01-01" max="2200-12-31"')}
 ${t.fields.map(inputFor).join("")}</div>
 ${signatureChoice()}<div class="staff">${icon("user-round")}<div>${e(me.name)}<small>${e(me.job)}${me.desk ? " · Окно " + e(me.desk) : ""}</small></div></div>
 <div class="bottom actions issue-actions">${btn("store-draft", "Сохранить черновик", "save", "plain")}${btn("inspect", "Предпросмотр", "eye")}${submit("Оформить справку", "file-check-2")}</div></form></div>`;
  updateOptions();
  progress();
  updateNumberPreview();
  animateContent();
  window.scrollTo(0, 0);
}
async function issue(data, confirmed = false) {
  const vals = current.fields.map((f, i) => {
    if (f.type !== "table") return data["v" + i] ?? "";
    if ($("#v" + i).closest("[hidden]")) return [];
    const rows = $$("#v" + i + " tbody tr")
      .map((row) => Array.from(row.querySelectorAll("input"), (input) => input.value.trim()))
      .filter((row) => row.some(Boolean));
    if ((f.required && !rows.length) || rows.some((row) => row.some((cell) => !cell))) nextMissing();
    ensure(!f.required || rows.length, "Заполните таблицу «" + f.name + "»");
    ensure(
      rows.every((row) => row.every(Boolean)),
      "Заполните все ячейки таблицы «" + f.name + "» или удалите лишнюю строку",
    );
    return rows;
  });
  const v = Object.fromEntries(current.fields.map((f, i) => [f.name, vals[i]]));
  for (const [a, b] of [
    ["Начало периода", "Конец периода"],
    ["Дата запроса", "Дата ответа"],
    ["Дата приёма", "Дата готовности"],
    ["Дата рождения", "Дата регистрации"],
  ]) {
    ensure(!v[a] || !v[b] || v[a] <= v[b], "Проверьте последовательность дат «" + a + "» и «" + b + "»");
  }
  ensure(!v["Дата рождения"] || v["Дата рождения"] <= data.date, "Дата рождения позже даты выдачи");
  if (!confirmed) {
    const same = db.records.find(
      (r) =>
        r.status === "Выдана" &&
        r.date === data.date &&
        r.template.num === current.num &&
        norm(r.applicant) === norm(data.applicant),
    );
    if (same) {
      confirmBox(
        "Возможная повторная выдача",
        "На эту дату уже оформлена справка того же типа для «" +
          same.applicant +
          "». Номер " +
          same.id +
          ". Продолжить оформление второй справки?",
        "Оформить ещё одну",
        () => issue(data, true),
      );
      return;
    }
  }
  return busyTask("Формирование документа и генерация PDF…", async () => {
  await reserveNumber();
  await flushDraft();
  ensure(!draftFailed, "Сохраните черновик ещё раз.");
  const result = await write("issue", {
    request: activeDraft.id,
    updated: activeDraft.updated,
    templateId: current.id,
    template: current,
    applicant: data.applicant,
    date: data.date,
    values: vals,
    signature: data.signature,
  });
  const r = db.records.find((x) => x.id === result.id);
  ensure(r, "Откройте реестр для сверки выдачи.");
  clearIssuedDraft();
  await preview(r, true);
  notify("Справка сохранена в «МоиДокументы»");
  });
}
function paper(r) {
  const { office: o, template: t } = r;
  const data = new Map(
    special.map((k, i) => [k, e([r.applicant, dateRU(r.date), r.name, r.id, r.job, r.desk][i])]),
  );
  t.fields.forEach((f, i) => {
    const v = r.values[i];
    let html;
    if (f.type === "table")
      html = v.length
        ? `<table><thead><tr>${f.options.map((c) => "<th>" + e(c) + "</th>").join("")}</tr></thead><tbody>${v.map((row) => "<tr>" + row.map((c) => "<td>" + e(c) + "</td>").join("") + "</tr>").join("")}</tbody></table>`
        : "";
    else html = e(!v ? "—" : f.type === "date" ? dateRU(v) : v);
    data.set(f.name, html);
  });
  const contents = t.body
    .split("\n")
    .map((line) => {
      const tags = Array.from(line.matchAll(/{([^{}]+)}/g), (m) => m[1]);
      if (tags.length && tags.every((k) => !data.get(k) || data.get(k) === "—")) return "";
      const html = line
        .split(/{([^{}]+)}/g)
        .map((text, index) => (index % 2 ? data.get(text) || "" : e(text)))
        .join("");
      return '<div class="para">' + html + "</div>";
    })
    .join("");
  const title = t.title.replace(/^справка\s+/iu, "");
  return `<article class="paper">
    <section class="letterhead">
     <div class="letter-brand">${logo}<strong>Многофункциональный центр предоставления государственных и муниципальных услуг</strong></div>
     <div class="letter-address"><strong>${e(o.name)}</strong><small>${e(o.address)}<br>${e(o.contacts)}<br>${e(o.details)}</small></div>
    </section>
    <div class="serial"><strong>№ ${e(r.id)}</strong><span>Форма ${e(t.code)}</span><time>${dateRU(r.date)}</time></div>
    <h2>СПРАВКА</h2><h3 class="subject">${e(title)}</h3>
    ${r.status === "Аннулирована" ? '<h2 class="red">АННУЛИРОВАНА</h2><p>Причина: ' + e(r.revocationReason || "Не указана в прежней версии") + '</p>' : ""}
    ${contents}
    <div class="paper-foot">
      <div class="signature">${signatureBlock(r)}<div>Рег. код · ${e(t.num)}</div></div>
      <div class="paper-base"><div><strong>Оформил(а)</strong><small>${e(r.name)}<br>${e(r.job)}${r.desk ? " · Окно " + e(r.desk) : ""}</small></div>
      ${qrBlock(r)}</div>
    </div></article>`;
}
async function preview(r, fresh = false) {
  const view = $("#main");
  const actual = r.checksum ? await fingerprint(r) : null;
  if (!me || view !== $("#main")) return;
  const hash = r.checksum || actual;
  if (!fresh) previousY = window.scrollY;
  const main = $("#main");
  previewRecord = r;
  $("#preview")?.remove();
  if (!fresh) $("#archive").hidden = true;
  else main.replaceChildren();
  const section = document.createElement("section");
  section.id = "preview";
  section.innerHTML = `<div class="heading">${btn(fresh ? "nav" : "return", "МоиДокументы", "arrow-left", "plain", "archive")}
 <div class="actions">${btn("verify-record", "Сверить QR", "qr", "", r.id)}${btn("copy-number", "Копировать номер", "copy", "", r.id)}${!archiveOnly && !admin() && r.status === "Выдана" && db.templates.some((t) => t.id === r.template.id && t.num === r.template.num && !!t.anonymous === !!r.template.anonymous) ? btn("repeat", "Создать на основе", "files", "", r.id) : ""}${fresh ? btn("nav", "Новая справка", "plus", "", "issue") : ""}${r.status === "Аннулирована" ? "" : btn("print", "Печать / PDF", "printer", "primary")}</div></div>${actual !== hash ? '<p class="warn">Контрольная сумма записи изменилась. Проверьте источник данных.</p>' : ""}${paper(r)}`;
  main.append(section);
  section.querySelector(".heading").insertAdjacentHTML("afterend", printControls() + `<div class="record-lifecycle">${lifecycleInfo(r)}</div>`);
  applyPrintMode();
  window.scrollTo(0, 0);
}
function pick(id, title, pairs) {
  return `<label>${title}<select id="${id}">${options([["", "Все"], ...pairs])}</select></label>`;
}
function archive() {
  onlyMine = false;
  scope = "all";
  count = 12;
  $("#main").innerHTML = portalView();
  renderArchive();
}
const badge = (s) =>
  `<span class="badge ${["Аннулирована", "Заблокирован"].includes(s) ? "off" : s === "Распечатана" ? "printed" : ""}">${icon(["Аннулирована","Заблокирован"].includes(s) ? "ban" : s === "Распечатана" ? "printer" : "circle-check",18)}${e(s)}</span>`;
function registry(rows, manage) {
  const pins = new Set(pinned());
  return `<div class="table-wrap scroll"><table><thead><tr><th>Номер и дата выдачи</th><th>Справка</th><th>Заявитель</th><th>Сотрудник</th><th>Статус</th><th>Действия</th></tr></thead><tbody>${rows
    .map(
      (r) => `
 <tr><td><button class="link" data-action="view" data-id="${e(r.id)}" title="${e(r.id)}">${e(shortNumber(r))}</button><small>${dateRU(r.date)} · ${modeName(r)}</small></td>
 <td>${e(r.template.title)}<small>${e(r.template.num)} · ${e(r.template.code)}</small></td>
 <td data-label="Заявитель">${e(r.applicant)}</td><td data-label="Сотрудник">${e(r.name)}<small>Создана ${new Date(r.created).toLocaleString("ru-RU")}</small></td><td>${badge(recordStatus(r))}</td>
 <td><div class="actions tight">${manage ? pinButton(r, pins) : ""}${ib("view", "Просмотреть", "eye", r.id)}${manage ? recordButtons(r) : ib("reprint", "Печать / PDF", "printer", r.id)}</div></td></tr>`,
    )
    .join("")}</tbody></table></div>`;
}
function filtered() {
  const pins = new Set(pinned());
  const value = id => document.getElementById(id).value;
  const [signature, type, staff, start, end, status, desk, prints, field, query, sort] =
    ["signFilter","type","staff","date","until","status","desk-filter","print-filter","search-field","search","sort"].map(value);
  const match = searchMatcher(query);
  const searching = Boolean(query.trim());
  const rows = db.records.filter(r => {
    if (!belongs(r, scope, pins) || (onlyMine && !belongsToMe(r))) return false;
    if ((type && r.template.num !== type) || (staff && r.name !== staff) ||
        (desk && String(r.desk || "") !== desk) || (start && r.date < start) || (end && r.date > end)) return false;
    if (signature && signature !== (online(r) ? "online" : "paper")) return false;
    if (status && recordStatus(r) !== status && !(status === "Выдана" && r.status === status)) return false;
    if (prints === "repeat" && !(r.printCount > 1)) return false;
    if (prints === "never" && (r.printedAt || r.printCount > 0)) return false;
    if (!searching) return true;
    if (field === "number") return match(r.id, shortNumber(r));
    if (field === "applicant") return match(r.applicant);
    if (field === "form") return match(r.template.title, r.template.num, r.template.code);
    return match(r.id, shortNumber(r), r.applicant, r.template.title, r.template.num,
      r.template.code, r.template.group, r.name, r.desk, r.revocationReason);
  });
  const sorters = {
    new: (a,b) => b.created.localeCompare(a.created),
    old: (a,b) => a.created.localeCompare(b.created),
    name: (a,b) => a.applicant.localeCompare(b.applicant, "ru"),
    issued: (a,b) => b.date.localeCompare(a.date),
    prints: (a,b) => (b.printCount || 0) - (a.printCount || 0),
    lastPrint: (a,b) => (b.printedAt || "").localeCompare(a.printedAt || ""),
  };
  return rows.sort(sorters[sort]);
}
function renderArchive() {
  portalTools();
  $("#archive [data-action=mine]").classList.toggle("active", onlyMine);
  $("#date").max = $("#until").value;
  $("#until").min = $("#date").value;
  if ($("#date").value && $("#until").value && $("#until").value < $("#date").value) {
    $("#results").innerHTML = empty("Проверьте даты", "Дата окончания раньше даты начала периода");
    return;
  }
  const rows = filtered();
  $("#results").innerHTML = rows.length
    ? `<div class="result-info"><span>Найдено · ${rows.length}</span><div class="actions">${btn("selection-summary","Сводка","chart-column","plain")}${btn("copy-numbers","Копировать номера","copy","plain")}</div></div>` +
      (portalTable() ? registry(rows.slice(0, count), true) : portalCards(rows.slice(0, count))) +
      more(rows.length)
    : portalEmpty();
}
function exportJSON() {
  const records = filtered().map(({ token, ...r }) => r);
  ensure(records.length, "Нет записей для экспорта");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify({ format: "mfc-archive-1", records }, null, 2)], { type: "application/json" }),
  );
  a.download = "МоиДокументы-" + day() + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  notify("Экспортировано записей — " + records.length);
}
async function importJSON(file) {
  ensure(admin(), "Импорт доступен администратору.");
  let records;
  try {
    ensure(file.size < 10 * 1024 * 1024);
    records = parseRecords(await file.text());
  } catch {
    throw Error("Неверный формат реестра. Выберите JSON этой системы размером до 10 МБ.");
  }
  const ids = new Set(db.records.map((r) => r.id));
  const fresh = records.filter((r) => !ids.has(r.id) && ids.add(r.id));
  ensure(fresh.length, "Новых записей нет. Совпадающие номера пропущены.");
  confirmBox(
    "Импорт реестра",
    "Добавить записей — " +
      fresh.length +
      ". Пропущено совпадений — " +
      (records.length - fresh.length) +
      ". Текущие записи сохранятся.",
    "Импортировать",
    async () => {
      const result = await write("import", { records: fresh });
      archive();
      notify("Добавлено записей — " + result.count);
    },
  );
}
function stats() {
  const rows = db.records,
    issued = rows.filter((r) => r.status === "Выдана");
  function breakdown(title, fn) {
    const map = new Map();
    for (const r of issued) map.set(fn(r), (map.get(fn(r)) || 0) + 1);
    return `<div class="panel"><h3>${title}</h3><div class="breakdown">${
      Array.from(map)
        .sort((a, b) => b[1] - a[1])
        .map(([label, n]) => `<div><span>${e(label)}</span><strong>${n}</strong></div>`)
        .join("") || "<p>Пока нет выдач</p>"
    }</div></div>`;
  }
  $("#main").innerHTML =
    heading(
      "Статистика",
      "Журнал и показатели выдачи справок",
      '<div class="actions">' +
        btn("journal", "Журнал действий", "file-search") +
        btn("nav", "Открыть архив", "folder-open", "primary", "archive") +
        "</div>",
    ) +
    `<div class="metrics">${[
      ["Выдано сегодня", issued.filter((r) => r.date === day()).length],
      ["За 7 дней", issued.filter((r) => { const start = new Date(); start.setDate(start.getDate() - 6); return r.date >= day(start) && r.date <= day(); }).length],
      ["Выдано всего", issued.length],
      ["Аннулировано", rows.length - issued.length],
      ["Активные сотрудники", db.users.filter((u) => !u.blocked && u.role === "operator").length],
    ]
      .map(([k, v]) => `<div class="panel">${k}<h1>${v}</h1></div>`)
      .join("")}</div>
 ${weekPanel(issued)}<div class="grid">${breakdown("По сотрудникам", (r) => r.name)}${breakdown("По номерам справок", (r) => r.template.num + " · " + r.template.title)}</div><h2 class="journal">Последние выдачи</h2>` +
    (rows.length ? registry(rows.slice(0, 5), false) : empty("В журнале пока нет записей"));
}
function usersPage() {
  $("#main").innerHTML =
    heading(
      "Сотрудники",
      "Учётные записи и права доступа",
      btn("user", "Добавить сотрудника", "plus", "primary"),
    ) +
    `
 <div class="table-wrap scroll"><table><thead><tr><th>ФИО и логин</th><th>Должность</th><th>Окно</th><th>Роль</th><th>Статус</th><th>Действия</th></tr></thead>
 <tbody>${db.users.map((u) => `<tr><td><strong>${e(u.name)}</strong><small>${e(u.login)}${u.id === me.id ? " · Вы" : ""}</small></td><td>${e(u.job)}</td><td data-label="Окно">${e(u.desk) || "—"}</td><td>${roles[u.role]}</td><td>${badge(u.blocked ? "Заблокирован" : "Активен")}</td><td><div class="actions tight">${ib("user", "Редактировать", "pencil", u.id)}${me.id === u.id ? "" : ib("block", u.blocked ? "Разблокировать" : "Заблокировать", u.blocked ? "user-round-check" : "ban", u.id) + ib("drop", "Удалить", "trash-2", u.id)}</div></td></tr>`).join("")}</tbody></table></div>`;
}
function editUser(id) {
  const u = db.users.find((u) => u.id === id) || {};
  show(
    id ? "Изменить сотрудника" : "Новый сотрудник",
    `<form id="user" data-id="${e(id)}"><div class="grid">
 ${field("ФИО", "name", u.name)}${field("Должность", "job", u.job)}${field("Окно", "desk", u.desk, "text", "")}
 ${select("Роль", "role", Object.entries(roles), u.role, me.id === id ? "disabled" : "required")}
 ${field("Логин", "login", u.login, "text", 'required pattern="[a-zA-Z0-9][a-zA-Z0-9_\\-]{2,39}" title="Латиница, цифры, дефис или подчёркивание, от 3 до 40 знаков" autocomplete="off"', "Латиница и цифры")}
 ${me.id === id ? "<p>Для смены пароля откройте свой профиль.</p>" : field(id ? "Новый пароль" : "Пароль", "password", "", "password", (id ? "" : "required ") + 'minlength="12" autocomplete="new-password"', id ? "Оставить прежний" : "От 12 символов")}</div>
 <div class="actions bottom">${btn("close", "Отмена")}${submit("Сохранить")}</div></form>`,
    true,
  );
}
async function saveUser(d, id) {
  ensure(!db.users.some((u) => u.id !== id && norm(u.login) === norm(d.login)), "Логин уже занят");
  const { password, ...inputs } = d;
  inputs.login = inputs.login.toLowerCase();
  if (id === me.id) inputs.role = me.role;
  await manageStaff(id ? "edit" : "add", id, inputs, password);
  navigate("users");
  notify("Учётная запись сохранена");
}
function offices() {
  $("#main").innerHTML =
    heading("Настройки", "Реквизиты отделений и подписи на новых бланках") +
    '<form id="offices">' +
    db.offices
      .map(
        (o, i) =>
          `<div class="panel"><h3>${groups[i]}</h3><div class="grid">${Object.entries(o)
            .map(([k, v], j) =>
              field(
                [
                  "Отделение",
                  "Адрес",
                  "Телефон и почта",
                  "ИНН и ОГРН",
                  "Должность руководителя",
                  "ФИО руководителя",
                ][j],
                i + k,
                v,
              ),
            )
            .join("")}</div></div>`,
      )
      .join("") +
    '<div class="bottom actions">' +
    submit("Сохранить настройки", "save") +
    "</div></form>";
}
function editorRow(f, index) {
  return `<div class="editor-row" data-index="${index}">
 ${field("Название", "fname", f.name)}${select("Тип", "ftype", Object.entries(types), f.type)}
 <label class="inline"><input name="required" type="checkbox" ${f.required ? "checked" : ""}>Обязательно</label>
 <div class="actions tight">${ib("insert", "Вставить в текст", "plus")}${ib("remove-field", "Удалить поле", "trash-2")}</div>
 <label class="full variants" ${["select", "table"].includes(f.type) ? "" : "hidden"}>Варианты списка или заголовки столбцов через |<input name="variants" value="${e((f.options || []).join(" | "))}" placeholder="Первый | Второй"></label></div>`;
}
function template(id) {
  editing = db.templates.find((t) => t.id === id) || {
    fields: [],
    body: "Настоящая справка выдана гражданину(ке) {Заявитель}.",
    group: groups[0],
  };
  const t = editing;
  $("#main").innerHTML =
    `<div class="narrow">${btn("nav", "Все шаблоны", "arrow-left", "plain back", "templates")}${heading(id ? "Редактирование шаблона" : "Новый шаблон", "Изменения применяются к новым справкам")}
 <form id="template" class="panel"><div class="grid">
 ${field("Название справки", "title", t.title)}${select("Раздел", "group", groups, t.group)}
 ${field("Номер справки", "num", t.num, "text", 'required maxlength="40" pattern="[А-Яа-яЁёA-Za-z0-9._\\-]+" title="Используйте буквы, цифры, дефис или точку"', "МФЦ-046")}
 ${field("Код формы", "code", t.code, "text", "required", "СФ-046")}</div>
 <label class="inline"><input type="checkbox" name="anonymous" ${t.anonymous ? "checked" : ""}>Вместо ФИО запрашивать внутренний код</label>
 <h3>Поля формы</h3><p>Заявитель, дата выдачи и данные сотрудника добавляются автоматически.</p>
 <div id="rows">${t.fields.map(editorRow).join("")}</div>
 ${btn("add-field", "Добавить поле", "plus", "plain red")}
 <h3>Текст бланка</h3><p>Нажмите на название или «+» у поля, чтобы вставить его в текст. Содержимое фигурных скобок должно совпадать с названием поля.</p>
 <div class="actions tokens">${special.map((n) => btn("token", n, "", "", n)).join("")}</div>
 <textarea name="body" id="body" required maxlength="20000" rows="10" aria-label="Текст бланка">${e(t.body)}</textarea>
 <div class="bottom actions">${id ? btn("del-template", "Удалить", "trash-2", "plain red", id) : ""}${btn("nav", "Отмена", "", "", "templates")}${submit("Сохранить шаблон")}</div></form></div>`;
  window.scrollTo(0, 0);
}
function insertToken(name) {
  ensure(name, "Сначала укажите название поля");
  const area = $("#body");
  area.setRangeText("{" + name + "}", area.selectionStart, area.selectionEnd, "end");
  area.focus();
}
async function saveTemplate(d) {
  ensure(
    !db.templates.some(
      (t) =>
        t.id !== editing.id &&
        [norm(t.num), norm(t.code)].some((v) => [norm(d.num), norm(d.code)].includes(v)),
    ),
    "Номер или код уже существует",
  );
  const fields = $$(".editor-row").map((el) => {
    const get = (n) => el.querySelector('[name="' + n + '"]');
    const f = {
      name: get("fname").value.trim(),
      type: get("ftype").value,
      required: get("required").checked,
    };
    if (["select", "table"].includes(f.type))
      f.options = get("variants")
        .value.split("|")
        .map((s) => s.trim());
    const old = editing.fields[el.dataset.index];
    if (f.type === "table" && old?.rows && old.options.length === f.options.length) f.rows = old.rows;
    return f;
  });
  const t = {
    id: editing.id || uid(),
    num: d.num,
    code: d.code,
    group: d.group,
    title: d.title,
    anonymous: !!d.anonymous,
    body: d.body,
    fields,
  };
  validateTemplate(t);
  await changeConfig("templates", (next) => {
    const i = next.templates.findIndex((x) => x.id === t.id);
    if (i === -1) next.templates.unshift(t);
    else next.templates[i] = t;
  });
  navigate("templates");
  notify("Шаблон сохранён");
}
function report(err) {
  const message = err.message || "Не удалось выполнить действие";
  if (modal.open) {
    modal.querySelector(".warn.error")?.remove();
    const el = document.createElement("p");
    el.className = "warn error";
    el.textContent = message;
    modal.append(el);
    el.scrollIntoView();
  } else notify(message, true);
}
document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const form = ev.target,
    button = ev.submitter;
  if (form.dataset.busy) return;
  form.dataset.busy = "1";
  if (button) button.disabled = true;
  try {
    const d = Object.fromEntries(
      Array.from(new FormData(form), ([k, v]) => [k, k.toLowerCase().endsWith("password") ? v : v.trim()]),
    );
    for (const input of form.querySelectorAll("[required]:enabled"))
      if (!input.value.trim()) {
        input.focus();
        throw Error("Заполните обязательные поля");
      }
    switch (form.id) {
      case "login": {
        await authenticate(d);
        break;
      }
      case "verify-form":
        await verifyLink(d.link);
        break;
      case "passwordChange":
        await setPassword(d);
        break;
      case "trust-browser":
        await saveTrustedBrowser(d.factor);
        break;
      case "device-login":
        await deviceLogin(d.code);
        break;
      case "mfa-login":
        await completeMfaLogin(d);
        break;
      case "mfa-enrollment":
        await confirmEnrollment(d);
        break;
      case "mfa-disable":
        await confirmDisable(d, form.dataset.factor);
        break;
      case "revoke": {
        const r = db.records.find((r) => r.id === form.dataset.id);
        ensure(r && d.reason.trim().length >= 3, "Укажите причину аннулирования");
        modal.close();
        try {
          await busyTask("Аннулируем справку…", () => rpc("document", { op: "revoke", p: { id: r.id, previous: r.status, reason: d.reason.trim() } }));
        } catch (error) {
          revokePrompt(r);
          $("#revoke [name=reason]").value = d.reason;
          throw error;
        }
        await syncData();
        archive();
        notify("Справка аннулирована; причина сохранена в реестре");
        break;
      }
      case "issue":
        await issue(d);
        break;
      case "user":
        await saveUser(d, form.dataset.id);
        break;
      case "template":
        await saveTemplate(d);
        break;
      case "offices":
        await changeConfig("offices", (next) =>
          next.offices.forEach((o, i) => Object.keys(o).forEach((k) => (o[k] = d[i + k]))),
        );
        notify("Настройки сохранены");
        break;
    }
  } catch (err) {
    report(err);
  } finally {
    delete form.dataset.busy;
    if (button) button.disabled = false;
  }
});
function renderResults() {
  if (page === "archive") renderArchive();
  else renderCatalog();
}
document.addEventListener("input", (ev) => {
  const el = ev.target;
  if (el.id === "person-search") renderPeople();
  if (el.id === "search" || el.id === "sort" || el.id === "catalog-order" || el.id === "field-search" || el.closest(".filter-grid")) {
    count = 12;
    renderResults();
  }
  if (el.closest("#issue")) {
    if (el.tagName === "SELECT") updateOptions();
    saveDraft();
  }
  if (el.name === "ftype")
    el.closest(".editor-row").querySelector(".variants").hidden = !["select", "table"].includes(el.value);
  if (el.name === "fname") {
    const token = el.closest(".editor-row").querySelector('[data-action="insert"]');
    token.title = "Вставить {" + el.value + "}";
  }
});
document.addEventListener("change", (ev) => {
  if (ev.target.id === "photo" && ev.target.files.length) {
    scanPhoto(ev.target.files[0]).catch(report);
    ev.target.value = "";
  }
  if (ev.target.id === "file" && ev.target.files.length) {
    importDatabaseFile(ev.target.files[0]).catch(report);
    ev.target.value = "";
  }
});
function recordAction(id, del) {
  const r = db.records.find((r) => r.id === id);
  if (!del && r.status === "Выдана") return revokePrompt(r);
  const status = r.status === "Выдана" ? "Аннулирована" : "Выдана";
  const title = del ? "Удалить" : status === "Аннулирована" ? "Аннулировать" : "Восстановить";
  confirmBox(
    title + " справку?",
    r.id + (del ? ". Восстановить запись можно будет только из резервной копии." : ""),
    title,
    async () => {
      await busyTask(del ? "Удаляем запись…" : "Восстанавливаем справку…", () => (del ? write("delete", {
        id,
        previous: r.status,
      }) : rpc("document", { op: "restore", p: { id, previous: r.status } })));
      if (!del) await syncData();
      archive();
      notify(del ? "Запись удалена" : "Статус изменён");
    },
  );
}
async function userAction(id, del) {
  const u = db.users.find((u) => u.id === id);
  ensure(u && id !== me.id);
  const action = del ? "Удалить" : u.blocked ? "Разблокировать" : "Заблокировать";
  confirmBox(
    action + " сотрудника?",
    u.name +
      ". Ранее оформленные справки останутся в архиве." +
      (del ? " Личные черновики будут удалены." : ""),
    action,
    async () => {
      await manageStaff(del ? "remove" : u.blocked ? "unblock" : "block", id);
      usersPage();
      notify("Список сотрудников обновлён");
    },
  );
}
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button[data-action]");
  if (!b) return;
  const { action: a, id } = b.dataset;
  if ($("#issue")?.dataset.busy || writing || navigationPending) return;
  try {
    if (a.startsWith("ticket-")) return await ticketAction(a.slice(7),id);
    switch (a) {
      default:
        if (!(await mfaAction(a, id)) && !(await backupAction(a, id))) await workAction(a, id);
        break;
      case "eye": {
        const pass = $("#pass"),
          hidden = pass.type === "password";
        pass.type = hidden ? "text" : "password";
        b.innerHTML = icon(hidden ? "eye-off" : "eye");
        b.title = hidden ? "Скрыть пароль" : "Показать пароль";
        b.setAttribute("aria-label", b.title);
        break;
      }
      case "help":
        help();
        break;
      case "resume-session":
        await startApp();
        break;
      case "choose-login":
        chooseLogin(id);
        break;
      case "google-link":
      case "google-login":
        await startGoogle(a === "google-link", b);
        break;
      case "trust-device":
        await trustBrowser();
        break;
      case "forget-devices":
        confirmBox("Отключить вход по коду?", "Все доверенные браузеры этой учётной записи будут отключены.", "Отключить", async () => {
          await rpc("forget_devices");
          if (trustedBrowser()?.login === me.login) localStorage.removeItem(trustedKey);
          profile();
          notify("Доверенные браузеры отключены");
        });
        break;
      case "close":
        modal.close();
        break;
      case "confirm":
        {
          const callback = confirmAction;
          confirmAction = null;
          modal.close();
          await callback();
        }
        break;
      case "journal":
        await journal();
        break;
      case "legacy":
        await migrateLocal();
        break;
      case "exit":
        await flushDraft();
        endSession();
        login();
        break;
      case "nav":
        await openScreen(id);
        break;
      case "back":
        await flushDraft();
        catalogBack();
        break;
      case "more":
        count += 12;
        renderResults();
        break;
      case "group":
        group = id;
        count = 12;
        renderCatalog();
        break;
      case "fill":
        fill(id);
        break;
      case "row":
        $("#v" + id + " tbody").insertAdjacentHTML("beforeend", tableRow(current.fields[id]));
        saveDraft();
        break;
      case "remove-row":
        b.closest("tr").remove();
        saveDraft();
        break;
      case "import":
        $("#file").click();
        break;
      case "export":
        exportJSON();
        break;
      case "reset":
        count = 12;
        archive();
        break;
      case "view":
      case "reprint": {
        await busyTask("Подготавливаем бланк…", async () => {
          await syncData();
          const r = db.records.find((r) => r.id === id);
          ensure(r, "Документ удалён. Обновите реестр.");
          if (page === "stats") navigate("archive");
          await preview(r);
        });
        if (a === "reprint") notify("Выберите формат бланка и нажмите «Печать / PDF»");
        break;
      }
      case "return":
        $("#preview").remove();
        $("#archive").hidden = false;
        previewRecord = null;
        animateContent();
        window.scrollTo(0, previousY);
        break;
      case "print":
        await printDocument();
        break;
      case "delete":
      case "cancel":
        recordAction(id, a === "delete");
        break;
      case "user":
        editUser(id);
        break;
      case "block":
      case "drop":
        await userAction(id, a === "drop");
        break;
      case "template":
        template(id);
        break;
      case "add-field":
        $("#rows").insertAdjacentHTML("beforeend", editorRow({ type: "text", required: true }, -1));
        $("#rows .editor-row:last-child input").focus();
        break;
      case "remove-field":
        b.closest(".editor-row").remove();
        break;
      case "token":
        insertToken(id);
        break;
      case "insert":
        insertToken(b.closest(".editor-row").querySelector("input").value.trim());
        break;
      case "del-template":
        confirmBox(
          "Удалить шаблон?",
          editing.title + ". Архивные справки не изменятся.",
          "Удалить",
          async () => {
            await changeConfig(
              "templates",
              (next) => (next.templates = next.templates.filter((t) => t.id !== id)),
            );
            navigate("templates");
            notify("Шаблон удалён");
          },
        );
        break;
    }
  } catch (err) {
    report(err);
  }
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
startApp();
