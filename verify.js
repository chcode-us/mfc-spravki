"use strict";

// Сверяем неизменяемые поля. Статус берём отдельно из текущего реестра,
// чтобы напечатанный QR оставался полезным после аннулирования.
async function fingerprint(r) {
  const t = r.template,
    o = r.office;
  const raw = JSON.stringify([
    "mfc-v1",
    r.id,
    r.created,
    r.date,
    r.applicant,
    r.staff,
    r.name,
    r.job,
    r.desk,
    online(r) ? "online" : "paper",
    t.num,
    t.title,
    t.code,
    t.group,
    t.body,
    !!t.anonymous,
    t.fields.map((f) => [f.name, f.type, f.required, f.options || []]),
    r.values,
    o.name,
    o.address,
    o.contacts,
    o.details,
    o.post,
    o.head,
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
function verificationURL(id, hash) {
  const base = new URL("./", location.href);
  base.hash = "verify=" + encodeURIComponent(id) + "~" + hash;
  return base.href;
}
function qrBlock(r, hash) {
  if (!hash) return '<div class="qr-placeholder">QR-код появится после регистрации</div>';
  const code = qrcode(0, "M");
  code.addData(verificationURL(r.id, hash), "Byte");
  code.make();
  return `<div class="paper-qr">${code.createSvgTag({ cellSize: 2, margin: 8, scalable: true })}
  <div><strong>Сверка с реестром</strong><small>Наведите камеру на QR-код или загрузите его фото в «МоиДокументы».</small>
  <small>Код сверки · ${e(hash.slice(0, 12))}</small></div></div>`;
}
function verifyPrompt() {
  show(
    "Проверка документа",
    `<p>Загрузите фото QR-кода или вставьте ссылку, которую показывает камера. Изображение обрабатывается в этом браузере.</p>
    <div class="qr-form"><input type="file" id="photo" accept="image/png,image/jpeg,image/webp" hidden>
    ${btn("photo", "Выбрать фото QR-кода", "qr", "pick-qr")}
    <form id="verify-form"><label>Ссылка из QR-кода<input name="link" type="text" required autocomplete="off" placeholder="https://…" maxlength="1200"></label>
    <div class="actions bottom">${btn("close", "Отмена")}${submit("Сверить с реестром", "file-search")}</div></form></div>`,
  );
}
async function scanPhoto(file) {
  const user = me;
  ensure(file && file.size <= 16 * 1024 * 1024, "Выберите изображение размером до 16 МБ.");
  const bitmap = await createImageBitmap(file).catch(() => null);
  ensure(bitmap, "Не удалось открыть изображение. Выберите PNG, JPEG или WebP.");
  const ratio = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const detected = jsQR(data.data, data.width, data.height);
  ensure(detected, "Код не распознан. Выберите крупное фото QR-кода без бликов.");
  if (me === user && modal.open) await verifyLink(detected.data);
}
function decodeLink(input) {
  let link;
  try {
    link = new URL(input);
  } catch {
    return null;
  }
  const base = new URL("./", location.href);
  if (link.origin !== base.origin || link.pathname !== base.pathname || link.search) return null;
  const match = link.hash.match(/^#verify=([^~]+)~([a-zA-Z0-9_-]{43})$/);
  if (!match) return null;
  let id;
  try {
    id = decodeURIComponent(match[1]);
  } catch {
    return null;
  }
  if (!/^[\p{L}\d._-]{1,80}$/u.test(id)) return null;
  return { id, hash: match[2] };
}
async function verifyLink(input) {
  const info = decodeLink(input);
  ensure(info, "Некорректная ссылка. Используйте QR-код из справки этой системы.");
  const { id, hash } = info;
  const r = db.records.find((row) => row.id === id);
  const viewer = me;
  if (!viewer) {
    show(
      "Сверка по QR-коду",
      `<div class="check-state">${icon("qr", 48)}<h3>Справка № ${e(id)}</h3>
      <p>${r ? "Войдите, чтобы сверить документ с записью в этом браузере." : "Записи в этом браузере нет. Подтвердить подлинность нельзя. Для сверки откройте ссылку на устройстве с реестром или загрузите фото QR-кода в «МоиДокументы» на этом устройстве после импорта реестра."}</p>
      ${btn("close", "Ко входу", "arrow-right", "primary")}</div>`,
    );
    return;
  }
  const actual = r ? await fingerprint(r) : null;
  if (me !== viewer) return;
  const same = r && actual === hash && (!r.checksum || r.checksum === actual);
  const [title, message, state] = !r
    ? [
        "Записи нет в этом браузере",
        "Подтвердить подлинность нельзя. Для сверки нужен реестр, содержащий эту справку.",
        "unknown",
      ]
    : !same
      ? [
          "Данные не совпадают",
          "Контрольная сумма из QR-кода или записи отличается от расчётной. Проверьте источник документа.",
          "invalid",
        ]
      : r.status === "Аннулирована"
        ? ["Справка аннулирована", "В текущем реестре выдача аннулирована.", "invalid"]
        : [
            "Код совпадает с записью",
            "Сравните бумажный документ с сохранённым бланком. Скопированный QR-код сам по себе не подтверждает подлинность бумаги.",
            "valid",
          ];
  show(
    "Проверка документа",
    `<div class="check-state ${state}">${icon(state === "valid" ? "circle-check" : state === "unknown" ? "file-search" : "circle-alert", 48)}
   <h3>${title}</h3><p>№ ${e(id)}</p><p>${message}</p>
   ${same ? `<div class="match-summary"><strong>${e(r.template.title)}</strong><small>${dateRU(r.date)} · ${e(r.status)}</small></div>` : ""}
   <small>Источник — локальный реестр этого браузера. Сведения из импортированного файла могут устареть.</small>
   <div class="actions bottom">${btn("verify", "Другой QR-код", "qr")}${same ? btn("matched", "Открыть бланк", "file-text", "primary", id) : btn("close", "Закрыть")}</div></div>`,
  );
}
function checkFragment() {
  if (!location.hash.startsWith("#verify=")) return;
  const url = location.href;
  if (me) history.replaceState(null, "", location.pathname + location.search);
  verifyLink(url).catch(() =>
    show("Проверка документа", "<p>Ссылка не распознана. Отсканируйте QR-код ещё раз.</p>"),
  );
}
window.addEventListener("hashchange", () => {
  if (db) checkFragment();
});
