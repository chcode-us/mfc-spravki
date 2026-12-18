"use strict";

const online = (r) => r.signature === "online";
const modeName = (r) => (online(r) ? "Онлайн-отметка" : "На бумаге");
function signatureChoice() {
  return `<fieldset class="sign-choice">
  <legend>Способ подписания</legend>
  <div>
   <label><input type="radio" name="signature" value="paper" checked>${icon("pen", 25)}
    <span>На бумаге<small>Оставить строку для подписи</small></span></label>
   <label><input type="radio" name="signature" value="online">${icon("online", 27)}
    <span>Онлайн<small>Отметка «ПОДПИСАНО ОНЛАЙН»</small></span></label>
  </div>
  <p>${icon("info", 17)} Отметка содержит ваше имя и время оформления. Она не заменяет электронную подпись.</p>
 </fieldset>`;
}
function signatureBlock(r) {
  const office = r.office;
  const seal = `<div class="document-seal"><img src="./assets/seal.svg" width="106" height="106" alt="МФЦ · Оформлено · визуальная отметка"></div>`;
  if (!online(r))
    return `<div>${e(office.post)}<br><strong>${e(office.head)}</strong></div>
     <div>___________________<small>Подпись</small></div>${seal}`;
  return `<div>${e(r.job)}<br><strong>${e(r.name)}</strong></div>
    <div class="online-mark"><div>${printedSignatureMark}<strong>ПОДПИСАНО ОНЛАЙН</strong></div>
    <small>Визуальная отметка без ЭП</small></div>
    <div class="seal-with-time">${seal}<small>${r.id === "не присвоен" ? "Предпросмотр" : new Date(r.created).toLocaleString("ru-RU")}</small></div>`;
}

// Сокращаем только представление прежних номеров. Исходный номер остаётся в бланке.
function shortNumber(r) {
  return r.id.replace(
    /^МФЦ-(МВД-)?(\d{3})-\d{2}(\d{2})\d{4}-([A-F0-9]{8})$/u,
    (_, mvd, form, year, tail) => (mvd ? "МВД-" : "") + form + "-" + year + "-" + tail,
  );
}

let scope = "all";
let previousY = 0;
const pinned = () => personal("pins", []);
const portalTable = () => personal("portalTable", false);
const sections = [
  ["all", "Все документы", "docs"],
  ["mine", "Мои выдачи", "my-docs"],
  ["pin", "Закреплённые", "pinned"],
  ["online", "Онлайн-отметка", "online"],
  ["void", "Аннулированные", "ban"],
  ...groups.map((label, i) => [label, label, ["folder-paper", "heart-pulse", "shield-check"][i]]),
];
function belongs(r, id, pins) {
  switch (id) {
    case "all":
      return true;
    case "mine":
      return belongsToMe(r);
    case "pin":
      return pins.has(r.id);
    case "online":
      return online(r);
    case "void":
      return r.status === "Аннулирована";
    default:
      return r.template.group === id;
  }
}
function portalSidebar() {
  const pins = new Set(pinned());
  return sections
    .map(
      ([id, label, ico], i) => `
    ${i === 5 ? "<h3>Разделы</h3>" : ""}
    <button class="section-item" data-action="section" data-id="${e(id)}" aria-pressed="${scope === id}">
     ${icon(ico, 21)} <span>${label}</span><b>${db.records.filter((r) => belongs(r, id, pins)).length}</b>
    </button>`,
    )
    .join("");
}
function portalView() {
  const rows = db.records;
  const docs = new Map(rows.map((r) => [r.template.num, r.template.num + " · " + r.template.title]));
  const names = Array.from(new Set(rows.map((r) => r.name))).sort();
  return `<section id="archive">
  <div class="portal-hero">
   <div class="portal-intro"><h1>МоиДокументы</h1><p>Архив оформленных документов центра</p>${search("Найти по номеру, заявителю или справке")}</div>
   <div class="portal-summary">${[["Всего документов",rows.length,"files"],["Оформлено сегодня",rows.filter((r) => r.date === day() && r.status === "Выдана").length,"calendar-check-2"],["Распечатано",rows.filter((r) => r.status === "Выдана" && r.printedAt).length,"printer"],["Аннулировано",rows.filter((r) => r.status === "Аннулирована").length,"ban"]].map(([label,n,ico])=>`<div>${icon(ico,18)}<strong>${n}</strong><span>${label}</span></div>`).join("")}</div>
  </div>
  <div class="portal-layout">
   <aside>
    ${archiveOnly ? "" : admin() ? btn("nav", "Шаблоны", "files", "primary", "templates") : btn("nav", "Оформить справку", "file-plus-2", "primary", "issue")}
    ${btn("verify", "Проверить QR", "qr", "scan-button")}<div id="sections">${portalSidebar()}</div>
    ${!archiveOnly && admin() && localStorage.getItem(key) ? btn("legacy", "Перенос локальной базы", "upload") : ""}<div class="transfer">
     <h3>Обмен данными</h3>
     ${!archiveOnly && admin() ? btn("backup", "Резервная копия базы", "save", "plain") + btn("import", "Импорт JSON", "upload", "plain") : ""}${btn("export", "Экспорт реестра JSON", "download", "plain")}${btn("csv", "Экспорт CSV", "file-spreadsheet", "plain")}
     <input type="file" id="file" accept=".json,application/json" hidden>
    </div>
   </aside>
   <div class="portal-content">
    <div class="portal-bar">
     <h2 id="scope-name"></h2>
     <div class="portal-controls">
      ${btn("filters", "Фильтры", "filter")}
      <select id="sort" aria-label="Сортировка">${options([
        ["new", "Сначала новые"],
        ["old", "Сначала старые"],
        ["name", "По заявителю А–Я"],
        ["issued", "По дате выдачи"],
      ])}</select>
      <div class="density">${ib("portal-cards", "Карточки", "layout-grid")}${ib("portal-table", "Реестр", "table")}</div>
     </div>
    </div>
    <div class="panel filters" id="advanced" hidden>
     <div class="filter-grid">
      ${pick("type", "Тип справки", Array.from(docs).sort())}${pick("staff", "Сотрудник", names)}
      ${pick("status", "Статус", ["Оформлена", "Распечатана", "Аннулирована", ["Выдана", "Все действующие"]])}
      <label>Выдана с<input type="date" id="date"></label><label>По дату<input type="date" id="until"></label>
      ${pick("signFilter", "Способ подписания", [
        ["paper", "На бумаге"],
        ["online", "Онлайн-отметка"],
      ])}
     </div>
     <div class="archive-tools"><div class="actions">
      ${btn("mine", "Только мои", "user-round", "plain")}
      ${btn("period", "Сегодня", "", "plain", "1")}${btn("period", "7 дней", "", "plain", "7")}${btn("period", "30 дней", "", "plain", "30")}
     </div>${btn("reset", "Сбросить", "x", "plain")}</div>
    </div>
    <div id="criteria"></div>
    <div id="results"></div>
   </div>
  </div>
  </section>`;
}
function portalTools() {
  const criteria = [];
  const from = $("#date").value,
    to = $("#until").value;
  if (from || to)
    criteria.push(
      from === to
        ? dateRU(from)
        : [from && "С " + dateRU(from), to && "по " + dateRU(to)].filter(Boolean).join(" "),
    );
  for (const id of ["type", "staff", "status", "signFilter"]) {
    const el = $("#" + id);
    if (el.value) criteria.push(el.selectedOptions[0].textContent);
  }
  if (onlyMine && scope !== "mine") criteria.push("Только мои");
  if ($("#search").value.trim()) criteria.push("Поиск · " + $("#search").value.trim());
  $("#criteria").innerHTML = criteria.length
    ? criteria.map((str) => "<span>" + e(str) + "</span>").join("") + btn("reset", "Сбросить", "x", "plain")
    : "";
  const menu = $("#sections");
  const x = menu.scrollLeft;
  menu.innerHTML = portalSidebar();
  menu.scrollLeft = x;
  $("#scope-name").textContent = sections.find(([id]) => id === scope)[1];
  $("#archive [data-action=filters]").setAttribute("aria-expanded", String(!$("#advanced").hidden));
  $("#archive [data-action=filters]").classList.toggle("has-filter", !!criteria.length);
  $("#archive [data-action=portal-cards]").setAttribute("aria-pressed", String(!portalTable()));
  $("#archive [data-action=portal-table]").setAttribute("aria-pressed", String(portalTable()));
}
function togglePin(id) {
  const pins = pinned();
  const added = !pins.includes(id);
  remember("pins", added ? [id, ...pins] : pins.filter((k) => k !== id));
  renderArchive();
  notify(added ? "Документ закреплён" : "Документ откреплён");
}
function pinButton(r, pins) {
  const on = pins.has(r.id);
  return `<button data-action="pin" data-id="${e(r.id)}" class="ib pin" aria-pressed="${on}" aria-label="${on ? "Открепить" : "Закрепить"}" title="${on ? "Открепить" : "Закрепить"}">${icon("pinned", 19)}</button>`;
}
function recordButtons(r) {
  return (
    (r.status === "Аннулирована" ? "" : ib("reprint", "Печать / PDF", "printer", r.id)) +
    (!archiveOnly && admin()
      ? (r.status === "Выдана"
          ? ib("cancel", "Аннулировать", "ban", r.id)
          : ib("cancel", "Восстановить", "undo-2", r.id)) + ib("delete", "Удалить", "trash-2", r.id)
      : "")
  );
}
function portalCards(rows) {
  const pins = new Set(pinned());
  return (
    '<div class="records">' +
    rows
      .map(
        (r) => `
    <article class="record g${groups.indexOf(r.template.group)}">
      <div class="rec-top"><span class="doc">${icon(formIcon(r.template), 24)}</span>
       <div><small>${e(r.template.group)} · ${e(r.template.code)}</small>
        <button class="copy-id" data-action="copy-number" data-id="${e(r.id)}" title="Копировать полный номер ${e(r.id)}">№ ${e(shortNumber(r))} ${icon("copy", 15)}</button>
       </div>${pinButton(r, pins)}
      </div>
      <button class="rec-title" data-action="view" data-id="${e(r.id)}">${e(r.template.title)}</button>
      <div class="rec-person">${icon("user-round", 18)}<span>${e(r.applicant)}</span></div>
      <div class="rec-meta">${icon("calendar-days", 17)}<time>${dateRU(r.date)}</time><i></i>${icon(online(r) ? "online" : "pen", 18)}${modeName(r)}</div>
      <div class="rec-handler"><span>${e(r.name)}</span><time>${new Date(r.created).toLocaleString("ru-RU")}</time></div><div class="rec-footer">${badge(recordStatus(r))}<div class="actions tight">${ib("view", "Открыть бланк", "eye", r.id)}${recordButtons(r)}</div></div>
    </article>`,
      )
      .join("") +
    "</div>"
  );
}
function portalEmpty() {
  if (db.records.length || scope !== "all" || $("#criteria").childElementCount) {
    const unpinned = scope === "pin" && !pinned().length;
    return (
      empty(
        unpinned ? "Нет закреплённых документов" : "Ничего не найдено",
        unpinned
          ? "Нажмите значок булавки на карточке справки."
          : "Попробуйте другой запрос или измените фильтры.",
      ) +
      '<div class="more">' +
      btn("reset", "Все документы", "arrow-left") +
      "</div>"
    );
  }
  if (archiveOnly) return empty("Архив пока пуст", "Здесь появятся оформленные документы.");
  const quick = admin()
    ? [
        ["Сотрудники", "Управление доступом", "users-round", "users"],
        ["Статистика", "Журнал выдачи", "chart-column", "stats"],
      ]
    : [
        ["Каталог справок", db.templates.length + " форм", "file-plus-2", "issue"],
        ["Черновики", "Сохранено · " + drafts().length, "file-clock", "drafts"],
      ];
  return `<div class="welcome-docs"><div class="welcome-icon">${icon("folder-open", 54)}</div>
    <h3>Здесь появятся оформленные справки</h3>
    <p>Открывайте бланки, закрепляйте важные документы и печатайте копии.</p>
    ${admin() ? btn("import", "Загрузить реестр JSON", "upload") : ""}
   </div>
   <h3 class="quick-title">Быстрый доступ</h3><div class="portal-shortcuts">${quick
     .map(
       ([name, desc, ico, id]) => `
    <button data-action="nav" data-id="${id}"><span class="doc">${icon(ico, 24)}</span><span>${name}<small>${desc}</small></span>${icon("arrow-up-right")}</button>`,
     )
     .join("")}</div>`;
}
function portalAction(action, id) {
  switch (action) {
    case "filters":
      $("#advanced").hidden = !$("#advanced").hidden;
      portalTools();
      break;
    case "pin":
      togglePin(id);
      break;
    case "portal-cards":
    case "portal-table":
      remember("portalTable", action === "portal-table");
      renderArchive();
      break;
    case "section":
      scope = id;
      onlyMine = false;
      count = 12;
      for (const field of $$("#advanced select,#advanced input")) field.value = "";
      $("#search").value = "";
      renderArchive();
      break;
  }
}
