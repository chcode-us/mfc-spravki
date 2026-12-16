"use strict";

const motionReduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const nextPaint = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const loadCard = document.querySelector("#preloader .load-card").cloneNode(true);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function showLoader(title, detail, documents = false) {
  const layer = document.createElement("div");
  layer.className = "loading";
  layer.setAttribute("role", "status");
  const card = loadCard.cloneNode(true);
  card.querySelector("h2").textContent = title;
  const caption = card.querySelector("p");
  caption.textContent = detail;
  caption.hidden = !detail;
  if (documents) {
    card.querySelector(".load-scene").classList.add("documents");
    card.querySelector(".load-scene img").src = "./assets/portfolio.svg";
  }
  layer.append(card);
  document.body.append(layer);
  return layer;
}

async function dismissLoader(node, started, minimum) {
  if (!node) return;
  if (!motionReduced()) await delay(Math.max(0, minimum - (performance.now() - started)));
  node.classList.add("leaving");
  if (!motionReduced()) {
    // Wait for the actual CSS fade, including when a tab loses visibility.
    const transitions = node.getAnimations().filter((item) => item.transitionProperty === "opacity");
    await Promise.race([Promise.allSettled(transitions.map((item) => item.finished)), delay(800)]);
  }
  node.remove();
}

async function finishBoot() {
  await Promise.race([document.fonts.ready, delay(1800)]);
  await nextPaint();
  await dismissLoader(document.querySelector("#preloader"), performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0, 2200);
}

let taskQueue = Promise.resolve();
function busyTask(message, action) {
  const task = taskQueue.then(() => runTask(message, action));
  taskQueue = task.catch(() => {});
  return task;
}

async function runTask(message, action) {
  const started = performance.now();
  const layer = showLoader(message, "", true);
  const wasInert = app.inert;
  app.inert = true;
  try {
    await nextPaint();
    return await action();
  } finally {
    await dismissLoader(layer, started, 1550);
    app.inert = wasInert;
  }
}
function skeleton(host, label) {
  if (!host) return;
  host.setAttribute("aria-busy", "true");
  host.innerHTML = `<div class="skeleton-view" role="status"><span class="sr-only">${e(label)}</span><div class="skeleton-line title"></div><div class="skeleton-grid">${Array.from({ length: 6 }, () => '<div class="skeleton-card"><i></i><i></i><i></i></div>').join("")}</div></div>`;
}
let navigationPending = false;
async function openScreen(to) {
  if (navigationPending) return;
  navigationPending = true;
  let host;
  let cached;
  try {
  await flushDraft();
  host = $("#main");
  cached = host?.innerHTML;
  if (["archive", "stats", "issue", "templates"].includes(to)) skeleton(host, "Загрузка раздела…");
    await nextPaint();
    await syncData();
    navigate(to);
  } catch (error) {
    if (me && host === $("#main") && cached !== undefined) host.innerHTML = cached;
    throw error;
  } finally {
    navigationPending = false;
    host?.removeAttribute("aria-busy");
  }
}
function animateContent(node = $("#main")) {
  if (!node || motionReduced()) return;
  node.classList.remove("entering");
  void node.offsetWidth;
  node.classList.add("entering");
}
const recordStatus = (r) => r.status === "Аннулирована" ? "Аннулирована" : r.printedAt ? "Распечатана" : "Оформлена";
const belongsToMe = (r) => (r.ownerStaff || r.staff) === me.id;

let reservationSerial = 0;
let reservationJob = null;
let reservationTimer;
function updateNumberPreview() {
  clearTimeout(reservationTimer);
  const node = $("#number-preview");
  if (!node || !activeDraft || !current) return;
  const date = $("#issue [name=date]");
  delete node.dataset.number;
  node.textContent = date.validity.valid && date.value ? "Резервируем номер…" : "Укажите дату выдачи";
  reservationTimer = setTimeout(() => reserveNumber().catch((err) => {
    if ($("#number-preview")) $("#number-preview").textContent = err.message + " Номер будет запрошен при оформлении.";
  }), 300);
}
async function reserveNumber() {
  clearTimeout(reservationTimer);
  const owner = me;
  const draft = activeDraft;
  const template = current;
  const input = $("#issue [name=date]");
  if (!draft || !template || !input?.validity.valid || !input.value) return;
  const date = input.value;
  const serial = ++reservationSerial;
  const job = rpc("reserve_number", { template_id: template.id, issue_date: date, request_id: draft.id });
  reservationJob = job;
  const number = await job;
  if (me === owner && activeDraft?.id === draft.id && current === template && serial === reservationSerial && $("#number-preview")) {
    $("#number-preview").textContent = number;
    $("#number-preview").dataset.number = number;
  }
  return number;
}
function focusError(input) {
  if (!input) return;
  input.setAttribute("aria-invalid", "true");
  input.closest("label,.full")?.classList.add("field-error");
  input.scrollIntoView({ behavior: motionReduced() ? "instant" : "smooth", block: "center" });
  input.focus({ preventScroll: true });
}
document.addEventListener("invalid", (ev) => {
  const form = ev.target.closest("form");
  if (!form) return;
  ev.preventDefault();
  ev.target.setAttribute("aria-invalid", "true");
  ev.target.closest("label")?.classList.add("field-error");
  if (form.dataset.validating) return;
  form.dataset.validating = "1";
  queueMicrotask(() => {
    focusError(form.querySelector(":invalid"));
    notify("Проверьте выделенные поля: " + (form.querySelector(":invalid")?.validationMessage || "заполните обязательные поля"), true);
    delete form.dataset.validating;
  });
}, true);
document.addEventListener("input", (ev) => {
  const input = ev.target;
  if (input.validity?.valid && input.value.trim()) {
    input.removeAttribute("aria-invalid");
    input.closest("label,.full")?.classList.remove("field-error");
  }
  if (input.matches("#issue [name=date]")) updateNumberPreview();
});

let previewRecord = null;
let printMode = "a4";
const printModes = [["a4", "A4 · полный лист"], ["half", "½ A4 · верхняя половина"], ["a5", "A5 · отдельный лист"]];
function printControls() {
  return `<div class="print-toolbar"><label>Формат печати<select id="print-mode">${options(printModes, printMode)}</select></label><p id="print-hint">Печать в масштабе 100%, без колонтитулов браузера.</p></div>`;
}
function lifecycleInfo(r) {
  return `${badge(recordStatus(r))}${r.printedAt ? '<p>Последняя печать: ' + e(new Date(r.printedAt).toLocaleString("ru-RU")) + ' · ' + e(r.printedByName || "") + ' · Всего: ' + e(r.printCount || 1) + '</p>' : ""}${r.status === "Аннулирована" ? '<p>Причина аннулирования: ' + e(r.revocationReason || "Не указана в прежней версии") + '</p>' : ""}`;
}
function applyPrintMode() {
  const node = $("#preview .paper");
  if (!node) return;
  node.classList.toggle("compact-paper", printMode !== "a4");
  document.body.dataset.printMode = printMode;
  // Named pages allow native PDF/print size without depending on browser viewport.
  node.style.page = printMode === "a5" ? "document-a5" : printMode === "half" ? "document-half" : "document-a4";
  const hint = $("#print-hint");
  if (hint) hint.textContent = printMode === "a4" ? "A4 · масштаб 100%, отключите колонтитулы браузера." : printMode === "half" ? "Бланк 190 × 128 мм в верхней половине A4. Длинный текст продолжается на следующем листе; обрезки нет." : "Отдельный лист A5 · 148 × 210 мм, масштаб 100%.";
}
document.addEventListener("change", (ev) => {
  if (ev.target.id === "print-mode") {
    printMode = ev.target.value;
    applyPrintMode();
  }
});
let printInProgress = false;
async function printDocument() {
  ensure(previewRecord && $("#preview .paper"), "Сначала откройте бланк документа.");
  if (printInProgress) return;
  const record = previewRecord;
  ensure(record.status !== "Аннулирована", "Аннулированную справку нельзя выдать повторно. Создайте новый документ.");
  printInProgress = true;
  try {
    await busyTask("Формирование документа и генерация PDF…", async () => {
      applyPrintMode();
      await document.fonts.ready;
      await Promise.all(Array.from(document.querySelectorAll("#preview img"), (img) => img.decode().catch(() => {})));
      await rpc("document", { op: "prepare-print", p: { id: record.id, mode: printMode } });
    });
    // afterprint is also fired on cancellation. Only an explicit answer marks the record.
    let completed = false;
    const finished = () => {
      if (completed) return;
      completed = true;
      window.removeEventListener("afterprint", finished);
      if (!me || previewRecord?.id !== record.id) return;
      confirmBox("Документ распечатан или сохранён в PDF?", "Диалог печати закрыт. Подтвердите результат, чтобы отметить справку «Распечатана» в общем реестре.", "Да, отметить распечатанной", async () => {
        await busyTask("Сохраняем отметку печати…", async () => {
          await rpc("document", { op: "printed", p: { id: record.id, mode: printMode } });
          await syncData();
          previewRecord = db.records.find((r) => r.id === record.id);
          if (previewRecord && $("#preview .record-lifecycle")) $("#preview .record-lifecycle").innerHTML = lifecycleInfo(previewRecord);
        });
        notify("Справка отмечена как распечатанная");
      });
    };
    window.addEventListener("afterprint", finished);
    window.print();
  } finally {
    printInProgress = false;
  }
}
window.addEventListener("beforeprint", () => {
  document.body.classList.toggle("print-document", !!$("#preview .paper"));
  applyPrintMode();
});
window.addEventListener("afterprint", () => document.body.classList.remove("print-document"));
function revokePrompt(r) {
  show("Аннулировать справку", `<p>№ ${e(r.id)} · ${e(r.applicant)}</p><form id="revoke" data-id="${e(r.id)}"><label>Причина аннулирования<b> *</b><textarea name="reason" required minlength="3" maxlength="1000" rows="4" placeholder="Укажите причину"></textarea></label><div class="actions bottom">${btn("close", "Отмена")}${submit("Аннулировать", "ban")}</div></form>`);
}
