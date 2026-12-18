"use strict";

const release = "3.1.0";
let lastActive = Date.now();
let activeDraft = null;
let draftFailed = false;
let onlyMine = false;
let lastQuery = null;
const timeRU = (date) => new Date(date).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
const issuedToday = () =>
  db.records.filter((r) => r.staff === me.id && r.date === day() && r.status === "Выдана");
const favorites = () => personal("favorites", []).filter((id) => db.templates.some((t) => t.id === id));
const compact = () => personal("compact", false);

async function authenticate(d) {
  const screen = showLoader("Вход в систему", "Проверяем логин и пароль…");
  app.inert = true;
  const started = performance.now();
  try {
    session = normalizedSession(await authorize(d.login, d.password));
    if (await requireMfa({ login: d.login, remember: !!d.remember })) return;
    await syncData();
    const u = me;
    screen.querySelector("p").textContent =
      u.role === "admin" ? "Открываем панель администратора…" : "Открываем рабочее место…";
    if (d.remember) localStorage.setItem(key + "-login", d.login);
    else localStorage.removeItem(key + "-login");

    lastActive = Date.now();
    navigate();
    checkFragment();
  } catch (err) {
    endSession();
    throw err;
  } finally {
    await dismissLoader(screen, started, 2100);
    app.inert = false;
    document.querySelector("#mfa-login [name=code]")?.focus();
  }
}

async function startApp() {
  const saved = savedSession();
  try {
    if (await googleCallback(saved)) return;
    const auth = saved?.auth;
    if (!auth || typeof auth.access_token !== "string" || typeof auth.refresh_token !== "string" || !Number.isFinite(auth.expires_at) || !Number.isFinite(saved.lastActive)) {
      try { sessionStorage.removeItem(sessionKey); } catch { /* Хранилище недоступно. */ }
      login();
    } else if (Date.now() - saved.lastActive >= idleLimit) {
      session = auth;
      endSession();
      login();
      notify("Сеанс завершён после 15 минут бездействия");
    } else {
      session = auth;
      lastActive = Math.min(saved.lastActive, Date.now());
      const label = document.querySelector("#preloader p");
      if (label) label.textContent = "Восстанавливаем рабочее место…";
      if (await requireMfa({ screen: saved.screen })) return;
      await syncData();
      navigate(saved.screen);
    }
    checkFragment();
  } catch (error) {
    if (error.invalid) endSession();
    else { session = null; me = null; db = null; }
    login();
    if (!error.invalid && savedSession()) $("#login").insertAdjacentHTML("afterend", btn("resume-session", "Повторить восстановление входа", "refresh-cw", "plain"));
    report(error);
  } finally {
    await finishBoot();
  }
}

function profile() {
  show(
    "Моя учётная запись",
    `<div class="staff">${icon("user-round")}<div>${e(me.name)}<small>${e(me.job)} · ${e(me.login)}</small></div></div>
    <section class="security-panel"><h3>Защита входа</h3><p>Код из приложения на телефоне — дополнительный шаг после пароля.</p>${btn("mfa-settings", "Аутентификатор", "lock-keyhole")}</section>
    ${assurance() === "aal2" ? `<section class="security-panel"><h3>Вход по коду</h3><p>На личном устройстве можно входить по коду из приложения в течение 30 дней.</p><div class="actions">${btn("trust-device", "Доверять этому браузеру")}${btn("forget-devices", "Отключить все устройства")}</div></section>` : ""}
    ${googleButton(true)}
    <h3>Смена пароля</h3>
    <form id="passwordChange">
    ${field("Текущий пароль", "currentPassword", "", "password", 'required autocomplete="current-password"')}
    ${field("Новый пароль", "password", "", "password", 'required minlength="12" autocomplete="new-password"', "От 12 символов")}
    ${field("Повторите пароль", "repeatPassword", "", "password", 'required autocomplete="new-password"')}
    <div class="bottom actions">${btn("close", "Отмена")}${submit("Сменить пароль", "key-round")}</div>
    </form>`,
  );
  checkGoogle($("#modal .google-entry"), true);
}
async function setPassword(d) {
  ensure(d.password === d.repeatPassword, "Пароли не совпадают");
  ensure(d.password !== d.currentPassword, "Новый пароль совпадает с текущим");
  ensure(d.password.length >= 12 && new TextEncoder().encode(d.password).length <= 72, messages.password);
  const proof = await authorize(me.login, d.currentPassword);
  try {
    await request("/auth/v1/user", { password: d.password }, await access(), "PUT");
  } finally {
    await request("/auth/v1/logout?scope=local", {}, proof.access_token).catch(() => {});
  }
  endSession();
  login();
  modal.close();
  modal.replaceChildren();
  notify("Пароль изменён. Войдите заново.");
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
    `<div class="catalog-title"><h2>Каталог справок</h2><div class="catalog-options"><label class="inline"><input id="field-search" type="checkbox">Поиск по полям бланка</label><label>Порядок форм<select id="catalog-order">${options([["","Исходный"],["title","По названию"],["num","По номеру"]])}</select></label><div class="density">
   ${ib("tiles", "Карточки", "layout-grid")}${ib("list", "Список", "list")}</div></div></div>
   <div class="toolbar">${search("Найти по названию, номеру или коду формы")}
    <div class="switches">${["", ...groups, "Стоматология", ...(admin() ? [] : ["Избранное"])].map((g) => btn("group", g || "Все", g === "Избранное" ? "star" : "", "", g)).join("")}</div>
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
    <details class="form-fields"><summary>Поля бланка</summary><ul>${t.fields.map(f => "<li>" + e(f.name) + (f.required ? " · обязательно" : "") + "</li>").join("")}</ul></details>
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
    $("#catalog-order").value = state.order;
    $("#field-search").checked = state.fields;
    group = state.group;
    count = state.count;
    renderCatalog();
    window.scrollTo(0, state.y);
  }
}

// У каждого черновика отдельный ключ. Правки в разных вкладках не перезаписывают весь реестр.
function drafts() {
  return Object.keys(personalData)
    .filter((k) => k.startsWith("draft:"))
    .map((k) => personalData[k])
    .filter(Boolean)
    .sort((a, b) => b.updated - a.updated);
}
function draftsPage() {
  const items = drafts();
  $("#main").innerHTML =
    heading(
      "Черновики",
      "Доступны только вам на всех рабочих местах",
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
  const prior = pendingDraft?.prior ?? personalData["draft:" + draft.id]?.updated ?? null;
  draft.updated = Math.max(Date.now(), (activeDraft.updated || 0) + 1);
  pendingDraft = { draft, prior };
  activeDraft = draft;
  $("#saved").textContent = "Сохраняем в базе…";
  clearTimeout(saveTimer);
  if (manual) return flushDraft();
  saveTimer = setTimeout(flushDraft, 550);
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
  updateNumberPreview();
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
  confirmBox("Удалить черновик?", "Незавершённая справка будет удалена из базы.", "Удалить", async () => {
    await remember("draft:" + id, null);
    draftsPage();
    notify("Черновик удалён");
  });
}
function clearIssuedDraft() {
  delete personalData["draft:" + activeDraft.id];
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
const personLabels = ["Дата рождения", "Серия паспорта", "Номер паспорта", "Место рождения", "Адрес проживания", "Адрес регистрации", "СНИЛС", "Номер полиса ОМС"];
function archivedPeople(records = db.records) {
  const candidates = records.filter((r) => !r.template.anonymous && r.status === "Выдана").map((r) => {
    const values = Object.fromEntries(r.template.fields.map((f, i) => [f.name, typeof r.values[i] === "string" ? r.values[i].trim() : ""]));
    const digits = (s) => (s || "").replace(/\D/g, "");
    const identity = { birth: values["Дата рождения"] || "", passport: values["Серия паспорта"] && values["Номер паспорта"] ? digits(values["Серия паспорта"]) + digits(values["Номер паспорта"]) : "", snils: digits(values["СНИЛС"]), policy: digits(values["Номер полиса ОМС"]) };
    return { r, values, identity, name: norm(r.applicant).replace(/\s+/g, " ") };
  }).sort((a, b) => Object.values(b.identity).filter(Boolean).length - Object.values(a.identity).filter(Boolean).length || b.r.created.localeCompare(a.r.created));
  const people = [];
  for (const candidate of candidates) {
    const compatible = people.filter((p) => p.name === candidate.name && Object.keys(candidate.identity).every((k) => !p.identity[k] || !candidate.identity[k] || p.identity[k] === candidate.identity[k]));
    let person = compatible.length === 1 ? compatible[0] : compatible.find((p) => Object.keys(candidate.identity).some((k) => candidate.identity[k] && candidate.identity[k] === p.identity[k]));
    if (!person && compatible.length > 1 && !Object.values(candidate.identity).some(Boolean)) person = compatible.find((p) => !Object.values(p.identity).some(Boolean));
    if (!person) { person = { name:candidate.name, identity:{}, records:[] }; people.push(person); }
    person.records.push(candidate.r);
    for (const [k,v] of Object.entries(candidate.identity)) if (v) person.identity[k] = v;
  }
  for (const person of people) {
    person.records.sort((a,b) => b.created.localeCompare(a.created));
    person.latest = person.records[0];
    person.values = {};
    for (const r of person.records) r.template.fields.forEach((f,i) => {
      if (personLabels.includes(f.name) && typeof r.values[i] === "string" && r.values[i].trim() && !person.values[f.name]) person.values[f.name] = r.values[i];
    });
  }
  return people.sort((a,b) => b.latest.created.localeCompare(a.latest.created));
}
function renderPeople() {
  const q = $("#person-search").value;
  const match = searchMatcher(q);
  const people = archivedPeople().filter((p) => match(p.latest.applicant, ...p.records.map((r) => r.id)));
  $("#people").innerHTML =
    `<p class="people-total">Найдено заявителей · ${people.length}</p>` + people.slice(0, 30)
      .map(
        (p) =>
          `<button data-action="person" data-id="${e(p.latest.id)}">${icon("user-round")}<span>${e(p.latest.applicant)}<small>${p.identity.birth ? dateRU(p.identity.birth) + " · " : ""}${p.identity.passport ? "Паспорт ···· " + e(p.identity.passport.slice(-4)) + " · " : ""}Документов: ${p.records.length}</small><small>Последняя справка · ${dateRU(p.latest.date)} · ${e(p.latest.id)}</small></span>${icon("arrow-right")}</button>`,
      )
      .join("") + (!people.length ? "<p>Подходящих записей нет.</p>" : people.length > 30 ? "<p>Уточните ФИО или номер справки, чтобы найти нужного заявителя.</p>" : "");
}
function applyPerson(id) {
  const person = archivedPeople().find((p) => p.latest.id === id);
  const r = person?.latest;
  ensure(r && !r.template.anonymous && !current.anonymous && r.status === "Выдана");
  const name = $("#issue [name=applicant]");
  name.value = r.applicant;
  current.fields.forEach((f, i) => {
    if (!personLabels.includes(f.name) || f.type === "table") return;
    $("#issue [name=v" + i + "]").value = person.values[f.name] || "";
  });
  modal.close();
  updateOptions();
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
      "Причина аннулирования",
      "Последняя печать",
      "Количество печатей",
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
      recordStatus(r),
      modeName(r),
      r.revocationReason || "",
      r.printedAt ? new Date(r.printedAt).toLocaleString("ru-RU") : "",
      r.printCount || 0,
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
      await portalAction(action, id);
      break;
    case "photo":
      $("#photo").click();
      break;
    case "verify":
      verifyPrompt();
      break;
    case "verify-record": {
      const row = db.records.find((r) => r.id === id);
      await verifyLink(verificationURL(row.token));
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
      await flushDraft();
      await syncData();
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
      await saveDraft(true);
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
  if (Date.now() - lastActive >= idleLimit) {
    endSession();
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
      if (Date.now() - lastSessionSave > 5000) persistSession();
    },
    { capture: true, passive: true },
  );
}
document.addEventListener("visibilitychange", checkActivity);
window.addEventListener("pagehide", persistSession);
window.addEventListener("beforeunload", (event) => {
  if (draftFailed && document.querySelector("#issue")) {
    event.preventDefault();
    event.returnValue = true;
  }
});
document.addEventListener("keydown", (event) => {
  if (!me || modal.open || writing || navigationPending || document.querySelector(".loading")) return;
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
    else if ($("#issue")) flushDraft().then(catalogBack).catch(report);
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
        focusError(cell);
        return;
      }
      if (!started.length && block.querySelector("h3 b")) {
        if (!rows.length) block.querySelector("[data-action=row]").click();
        focusError(block.querySelector("input"));
        return;
      }
    } else {
      const input = block.querySelector("input,select");
      if (input && (!input.validity.valid || (input.required && !input.value.trim()))) {
        focusError(input);
        return;
      }
    }
  }
  inspect();
}
