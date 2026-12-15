"use strict";

const release = "1.1.0";
let lastActive = Date.now();
let activeDraft = null;
let draftFailed = false;
let onlyMine = false;
let lastQuery = null;
const personalKey = (what) => key + ":" + me.id + ":" + what;
const personal = (what, fallback) => JSON.parse(localStorage.getItem(personalKey(what))) ?? fallback;
const remember = (what, value) => localStorage.setItem(personalKey(what), JSON.stringify(value));
const timeRU = (date) => new Date(date).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const issuedToday = () =>
  db.records.filter((r) => r.staff === me.id && r.date === day() && r.status === "Выдана");
const favorites = () => personal("favorites", []).filter((id) => db.templates.some((t) => t.id === id));
const compact = () => personal("compact", false);

async function authenticate(d) {
  const screen = document.createElement("div");
  screen.className = "loading";
  screen.setAttribute("role", "status");
  screen.innerHTML = `<div class="boot">${logo}<h2>Вход в систему</h2><p>Проверяем логин и пароль…</p><div class="track"><div></div></div></div>`;
  app.inert = true;
  document.body.append(screen);
  const started = performance.now();
  try {
    const u = db.users.find((u) => norm(u.login) === norm(d.login));
    const verified = u && d.password && u.hash === (await hash(d.password, u.salt));
    ensure(verified && !u.blocked, "Неверный логин или пароль либо доступ закрыт");
    screen.querySelector("p").textContent =
      u.role === "admin" ? "Открываем панель администратора…" : "Открываем рабочее место…";
    screen.classList.add("ready");
    await Promise.all([
      document.fonts.ready,
      new Promise((resolve) => setTimeout(resolve, Math.max(0, 950 - (performance.now() - started)))),
    ]);
    db = read();
    const active = db.users.find(
      (x) => x.id === u.id && x.hash === u.hash && x.login === u.login && !x.blocked,
    );
    ensure(active, "Запись изменилась. Войдите заново.");
    if (d.remember) localStorage.setItem(key + "-login", d.login);
    else localStorage.removeItem(key + "-login");
    me = active;
    lastActive = Date.now();
    navigate();
    checkFragment();
  } finally {
    app.inert = false;
    screen.remove();
  }
}

function profile() {
  show(
    "Моя учётная запись",
    `<div class="staff">${icon("user-round")}<div>${e(me.name)}<small>${e(me.job)} · ${e(me.login)}</small></div></div>
    <h3>Смена пароля</h3>
    <form id="passwordChange">
    ${field("Текущий пароль", "currentPassword", "", "password", 'required autocomplete="current-password"')}
    ${field("Новый пароль", "password", "", "password", 'required minlength="8" autocomplete="new-password"', "От 8 символов")}
    ${field("Повторите пароль", "repeatPassword", "", "password", 'required autocomplete="new-password"')}
    <div class="bottom actions">${btn("close", "Отмена")}${submit("Сменить пароль", "key-round")}</div>
    </form>`,
  );
}
async function setPassword(d) {
  ensure(me.hash === (await hash(d.currentPassword, me.salt)), "Текущий пароль неверен");
  ensure(d.password === d.repeatPassword, "Пароли не совпадают");
  ensure(d.password !== d.currentPassword, "Новый пароль совпадает с текущим");
  const auth = await credentials(d.password);
  await change(null, (next) =>
    Object.assign(
      next.users.find((u) => u.id === me.id),
      auth,
    ),
  );
  modal.close();
  modal.replaceChildren();
  notify("Пароль изменён в этом браузере");
}

function clockLabel() {
  const date = new Date();
  const label = date.toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" });
  return label[0].toUpperCase() + label.slice(1) + " · " + timeRU(date);
}
function overview() {
  const firstName = me.name.trim().split(/\s+/)[1] || me.name;
  return `<section class="overview">
   <div class="stamp">${icon("clock-3", 16)} <span id="clock">${clockLabel()}</span>${me.desk ? '<span class="desk">Окно ' + e(me.desk) + "</span>" : ""}</div>
   <h1>Здравствуйте, ${e(firstName)}!</h1>
   <div class="shortcuts">
   ${[
     ["today", "calendar-check-2", "Выдано сегодня", issuedToday().length],
     ["drafts", "file-clock", "Черновики", drafts().length],
     ["favorites", "star", "Избранное", favorites().length],
   ]
     .map(
       ([action, i, label, n]) =>
         `<button data-action="${action}">${icon(i, 18)}${label} <strong id="num-${action}">${n}</strong></button>`,
     )
     .join("")}
   </div>
   </section>`;
}
function catalogTop() {
  const title = admin()
    ? heading(
        "Шаблоны справок",
        "Поля, тексты и категории документов",
        btn("template", "Добавить шаблон", "plus", "primary"),
      )
    : overview();
  return (
    title +
    `<div class="catalog-title"><h2>Каталог справок</h2><div class="density">
   ${ib("tiles", "Карточки", "layout-grid")}${ib("list", "Список", "list")}</div></div>
   <div class="toolbar">${search("Найти по названию, номеру или коду формы")}
    <div class="switches">${["", ...groups, ...(admin() ? [] : ["Избранное"])].map((g) => btn("group", g || "Все", g === "Избранное" ? "star" : "", "", g)).join("")}</div>
   </div><div id="results"></div>`
  );
}

function formIcon(t) {
  const map = [
    [/пошлин|задолженност|доход|капитал|пенсион/i, "banknote"],
    [/жительств|недвижим|жилищ/i, "house"],
    [/семь|брак|опек/i, "users-round"],
    [/документов|принятии/i, "clipboard-check"],
    [/судимости|алимент|правонаруш/i, "scale"],
    [/льгот|субсиди/i, "heart-handshake"],
    [/паспорт|гражданств/i, "id-card"],
    [/транспорт|дорожно/i, "car"],
    [/беременн/i, "baby"],
  ];
  return (
    map.find(([rx]) => rx.test(t.title))?.[1] ||
    ["file-text", "heart-pulse", "shield-check"][groups.indexOf(t.group)]
  );
}
function formCard(t, favorite) {
  return `<div class="form-tile">
    <button class="card g${groups.indexOf(t.group)}" data-action="${admin() ? "template" : "fill"}" data-id="${e(t.id)}">
     <span class="card-top"><span class="doc">${icon(formIcon(t), 21)}</span>${e(t.num)}</span>
     <strong>${e(t.title)}</strong><small>${e(t.group)} · ${e(t.code)}</small><span class="trailing">${icon(admin() ? "pencil" : "arrow-right", 18)}</span>
    </button>
    ${admin() ? "" : `<button type="button" class="ib favorite" aria-pressed="${favorite}" data-action="favorite" data-id="${e(t.id)}" title="${favorite ? "Убрать из избранного" : "В избранное"}" aria-label="Избранное · ${e(t.num)}">${icon("star", 18)}</button>`}
    </div>`;
}
function toggleFavorite(id) {
  const ids = favorites();
  const added = !ids.includes(id);
  remember("favorites", added ? [...ids, id] : ids.filter((k) => k !== id));
  renderCatalog();
  notify(added ? "Справка добавлена в избранное" : "Справка убрана из избранного");
}
function openToday() {
  navigate("archive");
  onlyMine = true;
  $("#date").value = $("#until").value = day();
  $("#status").value = "Выдана";
  renderArchive();
}
function catalogBack() {
  const state = lastQuery;
  navigate("issue");
  if (state) {
    $("#search").value = state.q;
    group = state.group;
    count = state.count;
    renderCatalog();
    window.scrollTo(0, state.y);
  }
}

// У каждого черновика отдельный ключ. Правки в разных вкладках не перезаписывают весь реестр.
function drafts() {
  const prefix = personalKey("draft:");
  return Object.keys(localStorage)
    .filter((k) => k.startsWith(prefix))
    .map((k) => JSON.parse(localStorage.getItem(k)))
    .filter(Boolean)
    .sort((a, b) => b.updated - a.updated);
}
function draftsPage() {
  const items = drafts();
  $("#main").innerHTML =
    heading(
      "Черновики",
      "Сохранены в этом браузере для вашей учётной записи",
      btn("nav", "Оформить справку", "plus", "primary", "issue"),
    ) +
    (items.length
      ? `<div class="draft-list">${items
          .map(
            (d) => `<article class="panel">
       <div class="doc">${icon("file-clock", 22)}</div><div><h3>${e(d.applicant || "Заявитель не указан")}</h3>
       <p>${e(d.num)} · ${e(d.title)}</p><small>Изменён ${new Date(d.updated).toLocaleString("ru-RU")}</small></div>
       <div class="actions">${btn("resume", "Продолжить", "arrow-right", "", d.id)}${ib("discard", "Удалить черновик", "trash-2", d.id)}</div></article>`,
          )
          .join("")}</div>`
      : empty("Нет незавершённых справок", "Начните заполнять форму. Черновик сохранится автоматически."));
}
function formValues() {
  return current.fields.map((f, i) => {
    const node = $("#issue .grid").children[i + 2];
    if (f.type === "table")
      return node.hidden
        ? []
        : Array.from(node.querySelectorAll("tbody tr"), (tr) =>
            Array.from(tr.querySelectorAll("input"), (input) => input.value),
          );
    return node.hidden ? "" : node.querySelector("input,select").value;
  });
}
function snapshot() {
  return {
    id: activeDraft.id,
    updated: Date.now(),
    templateId: current.id,
    num: current.num,
    title: current.title,
    fields: current.fields.map(({ name, type, options }) => ({ name, type, options })),
    anonymous: !!current.anonymous,
    signature: $("#issue [name=signature]:checked").value,
    applicant: $("#issue [name=applicant]").value,
    date: $("#issue [name=date]").value,
    values: formValues(),
  };
}
function progress() {
  const controls = $$("#issue .grid [required]:enabled");
  const tables = $$("#issue .full:not([hidden])").filter((el) => el.querySelector("h3 b"));
  const all = controls.length + tables.length;
  const valid =
    controls.filter((el) => el.value.trim() && el.validity.valid).length +
    tables.filter((el) => {
      const rows = Array.from(el.querySelectorAll("tbody tr"), (tr) =>
        Array.from(tr.querySelectorAll("input"), (x) => x.value.trim()),
      ).filter((r) => r.some(Boolean));
      return rows.length && rows.every((row) => row.every(Boolean));
    }).length;
  $("#progress").textContent = "Обязательные поля · " + valid + " из " + all;
  $("#completion").value = valid / all;
  $("#progress").parentElement.title =
    valid === all ? "Открыть предпросмотр" : "К следующему незаполненному полю";
}
function saveDraft(manual = false) {
  if (!$("#issue") || !activeDraft || !me) return;
  progress();
  const draft = snapshot();
  const stored = personal("draft:" + draft.id, null);
  if (activeDraft.updated && stored?.updated !== activeDraft.updated) {
    draft.id = uid();
    notify("Оригинал изменился в другой вкладке. Сохранена отдельная копия.");
  }
  try {
    remember("draft:" + draft.id, draft);
    draftFailed = false;
    activeDraft = draft;
    $("#saved").textContent = "Черновик сохранён · " + timeRU(draft.updated);
    if (manual) notify("Черновик сохранён");
  } catch {
    draftFailed = true;
    $("#saved").textContent = "Не удалось сохранить черновик";
    notify("Недостаточно места в браузере. Освободите место перед выходом.", true);
  }
}
function restoreValues(d) {
  const fields = d.template ? d.template.fields : d.fields;
  const anonymous = d.template ? !!d.template.anonymous : d.anonymous;
  ensure(anonymous === !!current.anonymous, "Изменился способ идентификации заявителя");
  $("#issue [name=applicant]").value = d.applicant;
  // Для новой выдачи по образцу сохранённой справки отметку выбирают заново.
  if (!d.template && online(d)) $("#issue [value=online]").checked = true;
  $("#issue [name=date]").value = d.template ? day() : d.date;
  let matched = 0;
  current.fields.forEach((f, i) => {
    const old = fields.findIndex((item) => item.name === f.name && item.type === f.type);
    if (old < 0) return;
    const value = d.values[old];
    if (f.type === "table") {
      if (JSON.stringify(f.options) !== JSON.stringify(fields[old].options)) return;
      $("#v" + i + " tbody").innerHTML = value.map((row) => tableRow(f, row)).join("");
    } else {
      if (f.type === "select" && value && !f.options.includes(value)) return;
      $("#issue [name=v" + i + "]").value = value;
    }
    matched++;
  });
  updateOptions();
  progress();
  if (matched !== fields.length || matched !== current.fields.length) {
    activeDraft = { id: uid() };
    notify("Шаблон изменился. Проверьте перенесённые поля, исходная запись сохранена.");
  }
}
function resumeDraft(id) {
  const d = personal("draft:" + id, null);
  ensure(d, "Черновик отсутствует");
  ensure(
    db.templates.some((t) => t.id === d.templateId && !!t.anonymous === d.anonymous),
    "Шаблон удалён или изменился. Обратитесь к администратору.",
  );
  navigate("issue");
  fill(d.templateId);
  activeDraft = d;
  restoreValues(d);
  $("#saved").textContent = "Черновик открыт · " + timeRU(d.updated);
}
function discardDraft(id) {
  confirmBox("Удалить черновик?", "Незавершённая справка будет удалена из этого браузера.", "Удалить", () => {
    localStorage.removeItem(personalKey("draft:" + id));
    draftsPage();
    notify("Черновик удалён");
  });
}
function clearIssuedDraft() {
  if (activeDraft?.updated && personal("draft:" + activeDraft.id, null)?.updated === activeDraft.updated)
    localStorage.removeItem(personalKey("draft:" + activeDraft.id));
  activeDraft = null;
  draftFailed = false;
}
function inspect() {
  const draft = snapshot();
  draft.values = draft.values.map((v) =>
    Array.isArray(v) ? v.filter((row) => row.some((s) => s.trim())) : v,
  );
  const r = createRecord(
    current,
    draft.applicant.trim() || "________________",
    draft.date || day(),
    draft.values,
    draft.signature,
  );
  r.id = "не присвоен";
  show(
    "Предпросмотр",
    `<p>Проверьте данные. Справка ещё не зарегистрирована.</p>${paper(r)}
    <div class="actions bottom">${btn("close", "Вернуться к форме", "arrow-left")}${btn("submit-issue", "Оформить справку", "file-check-2", "primary")}</div>`,
    true,
  );
  modal.classList.add("inspection");
}
function repeatRecord(id) {
  const r = db.records.find((r) => r.id === id);
  ensure(
    !admin() &&
      r?.status === "Выдана" &&
      db.templates.some(
        (t) => t.id === r.template.id && t.num === r.template.num && !!t.anonymous === !!r.template.anonymous,
      ),
    "Нет подходящего шаблона",
  );
  navigate("issue");
  fill(r.template.id);
  restoreValues(r);
  saveDraft();
  $("#issue [name=applicant]").focus();
}
function chooseApplicant() {
  show(
    "Заявитель из архива",
    `${search("ФИО или номер справки").replace('id="search"', 'id="person-search"')}<div id="people"></div>`,
  );
  renderPeople();
  $("#person-search").focus();
}
function renderPeople() {
  const q = $("#person-search").value;
  const records = db.records
    .filter((r) => !r.template.anonymous && r.status === "Выдана" && matches(q, r.applicant, r.id))
    .slice(0, 12);
  $("#people").innerHTML =
    records
      .map(
        (r) =>
          `<button data-action="person" data-id="${e(r.id)}">${icon("user-round")}<span>${e(r.applicant)}<small>${dateRU(r.date)} · ${e(r.id)}</small></span>${icon("arrow-right")}</button>`,
      )
      .join("") || "<p>Подходящих записей нет.</p>";
}
function applyPerson(id) {
  const r = db.records.find((r) => r.id === id);
  ensure(r && !r.template.anonymous && !current.anonymous && r.status === "Выдана");
  const name = $("#issue [name=applicant]");
  const trustedLabels = [
    "Дата рождения",
    "Серия паспорта",
    "Номер паспорта",
    "Место рождения",
    "Адрес проживания",
    "Адрес регистрации",
    "СНИЛС",
    "Номер полиса ОМС",
  ];
  name.value = r.applicant;
  current.fields.forEach((f, i) => {
    if (!trustedLabels.includes(f.name) || f.type === "table") return;
    const source = r.template.fields.findIndex((old) => old.name === f.name && old.type === f.type);
    $("#issue [name=v" + i + "]").value = source < 0 ? "" : r.values[source];
  });
  modal.close();
  saveDraft();
  notify("Проверьте ФИО и перенесённые данные заявителя");
}
function exportCSV() {
  const rows = filtered();
  ensure(rows.length, "Нет записей для экспорта");
  const quote = (value) => {
    const text = String(value).replace(/[\r\n]+/g, " ");
    return '"' + (/^[\s]*[=+@-]/.test(text) ? "'" : "") + text.replaceAll('"', '""') + '"';
  };
  const csv = [
    [
      "Номер",
      "Дата выдачи",
      "Создана",
      "Форма",
      "Тип",
      "Заявитель",
      "Сотрудник",
      "Окно",
      "Статус",
      "Способ подписания",
    ],
    ...rows.map((r) => [
      r.id,
      dateRU(r.date),
      new Date(r.created).toLocaleString("ru-RU"),
      r.template.num,
      r.template.title,
      r.applicant,
      r.name,
      r.desk,
      r.status,
      modeName(r),
    ]),
  ]
    .map((row) => row.map(quote).join(";"))
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "Реестр-" + day() + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  notify("Экспортировано записей — " + rows.length);
}

async function workAction(action, id) {
  switch (action) {
    default:
      portalAction(action, id);
      break;
    case "photo":
      $("#photo").click();
      break;
    case "verify":
      verifyPrompt();
      break;
    case "verify-record": {
      const row = db.records.find((r) => r.id === id);
      await verifyLink(verificationURL(id, row.checksum || (await fingerprint(row))));
      break;
    }
    case "matched": {
      modal.close();
      if ($("#preview")) $("#preview").remove();
      if (!$("#archive")) navigate("archive");
      await preview(db.records.find((r) => r.id === id));
      break;
    }
    case "day":
      navigate("archive");
      $("#date").value = $("#until").value = id;
      $("#status").value = "Выдана";
      renderArchive();
      break;
    case "missing":
      nextMissing();
      break;
    case "profile":
      profile();
      break;
    case "today":
      openToday();
      break;
    case "drafts":
      navigate("drafts");
      break;
    case "favorites":
      $("#search").value = "";
      group = "Избранное";
      count = 12;
      renderCatalog();
      $(".catalog-title").scrollIntoView({ block: "nearest" });
      break;
    case "favorite":
      toggleFavorite(id);
      break;
    case "tiles":
    case "list":
      remember("compact", action === "list");
      renderCatalog();
      break;
    case "store-draft":
      saveDraft(true);
      break;
    case "discard":
      discardDraft(id);
      break;
    case "resume":
      resumeDraft(id);
      break;
    case "inspect":
      inspect();
      break;
    case "submit-issue":
      modal.close();
      $("#issue").requestSubmit();
      break;
    case "repeat":
      repeatRecord(id);
      break;
    case "choose-person":
      chooseApplicant();
      break;
    case "person":
      applyPerson(id);
      break;
    case "copy-number":
      try {
        await navigator.clipboard.writeText(id);
        notify("Номер скопирован");
      } catch {
        show("Номер справки", `<input readonly value="${e(id)}" aria-label="Номер справки">`);
        $("#modal input").select();
      }
      break;
    case "mine":
      onlyMine = !onlyMine;
      count = 12;
      renderArchive();
      break;
    case "csv":
      exportCSV();
      break;
    case "period": {
      const start = new Date();
      start.setDate(start.getDate() - Number(id) + 1);
      $("#date").value = day(start);
      $("#until").value = day();
      count = 12;
      renderArchive();
      break;
    }
  }
}

function checkActivity() {
  if (!me) return;
  if (Date.now() - lastActive >= 15 * 60 * 1000) {
    me = null;
    login();
    notify("Сеанс завершён после 15 минут бездействия");
  }
}
setInterval(() => {
  checkActivity();
  const el = $("#clock");
  if (el) el.textContent = clockLabel();
}, 10000);
for (const event of ["pointerdown", "keydown", "input", "wheel", "pointermove"]) {
  document.addEventListener(
    event,
    () => {
      checkActivity();
      lastActive = Date.now();
    },
    { capture: true, passive: true },
  );
}
document.addEventListener("visibilitychange", checkActivity);
window.addEventListener("beforeunload", (event) => {
  if (draftFailed && document.querySelector("#issue")) {
    event.preventDefault();
    event.returnValue = true;
  }
});
document.addEventListener("keydown", (event) => {
  if (!me || modal.open) return;
  if ((event.ctrlKey || event.metaKey) && event.code === "KeyS" && $("#issue")) {
    event.preventDefault();
    saveDraft(true);
  }
  if (event.key === "/" && $("#search") && !$("#preview") && !event.target.matches("input,textarea,select")) {
    event.preventDefault();
    $("#search").focus();
    $("#search").select();
  }
  if (event.key === "Escape") {
    if ($("#preview")) $("#preview .heading button").click();
    else if ($("#issue")) catalogBack();
    else if (event.target.id === "search") {
      $("#search").value = "";
      count = 12;
      renderResults();
    }
  }
});

function weekPanel(records) {
  const week = Array.from({ length: 7 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() + i - 6);
    const iso = day(date);
    return {
      iso,
      label: date.toLocaleDateString("ru-RU", { weekday: "short" }),
      total: records.filter((r) => r.date === iso).length,
    };
  });
  const max = Math.max(...week.map((d) => d.total), 1);
  return `<section class="week panel"><div class="week-title"><h3>Выдачи за 7 дней</h3><span>Всего · ${week.reduce((sum, d) => sum + d.total, 0)}</span></div>
  <div class="days">${week
    .map(
      ({
        iso,
        label,
        total,
      }) => `<button data-action="day" data-id="${iso}" title="Открыть архив за ${dateRU(iso)}">
    <strong>${total}</strong><span style="height:${Math.max(3, Math.round((68 * total) / max))}px"></span><small>${label} <b>${dateRU(iso).slice(0, 5)}</b></small>
  </button>`,
    )
    .join("")}</div></section>`;
}
function nextMissing() {
  for (const block of $$("#issue .grid > :not([hidden])")) {
    if (block.querySelector("table")) {
      const rows = Array.from(block.querySelectorAll("tbody tr"));
      const started = rows.filter((tr) =>
        Array.from(tr.querySelectorAll("input")).some((el) => el.value.trim()),
      );
      const cell = started
        .flatMap((tr) => Array.from(tr.querySelectorAll("input")))
        .find((el) => !el.value.trim());
      if (cell) {
        cell.focus();
        return;
      }
      if (!started.length && block.querySelector("h3 b")) {
        if (!rows.length) block.querySelector("[data-action=row]").click();
        block.querySelector("input").focus();
        return;
      }
    } else {
      const input = block.querySelector("input,select");
      if (input && (!input.validity.valid || (input.required && !input.value.trim()))) {
        input.focus();
        return;
      }
    }
  }
  inspect();
}
