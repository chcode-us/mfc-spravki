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
function verificationURL(token) {
  const base = new URL("./", location.href);
  base.hash = "verify=" + token;
  return base.href;
}
function qrBlock(r) {
  if (!r.token) return '<div class="qr-placeholder">QR-код появится после регистрации</div>';
  const code = qrcode(0, "M");
  code.addData(verificationURL(r.token), "Byte");
  code.make();
  return `<div class="paper-qr">${code.createSvgTag({ cellSize: 2, margin: 8, scalable: true })}
  <div><strong>Сверка с реестром</strong><small>Наведите камеру на QR-код или загрузите его фото в «МоиДокументы».</small>
  <small>Код сверки · ${e(r.token.slice(0, 8))}</small></div></div>`;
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
  const code = link.hash.slice(8);
  if (!link.hash.startsWith("#verify=")) return null;
  if (/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(code)) return { code };
  const match = code.match(/^([^~]+)~([a-zA-Z0-9_-]{43})$/);
  return match ? { legacy: decodeURIComponent(match[1]), hash: match[2] } : null;
}
async function verifyLink(input) {
  const info = decodeLink(input);
  ensure(info, "Ссылка не распознана. Используйте QR этой системы.");
  const viewer = me;
  if (info.legacy && !viewer) {
    show(
      "Код прежней версии",
      "<p>Для сверки старого бланка войдите с паролем. Потребуется перенести запись из прежнего архива.</p>" +
        btn("close", "Ко входу", "arrow-right", "primary"),
    );
    return;
  }
  if (viewer) await syncData();
  if (viewer?.id !== me?.id) return;
  const row = me ? db.records.find((r) => (info.code ? r.token === info.code : r.id === info.legacy)) : null;
  if (info.legacy && row)
    ensure(
      (await fingerprint(row)) === info.hash && (!row.checksum || row.checksum === info.hash),
      "Контрольная сумма не совпадает с записью.",
    );
  const status = info.code
    ? await request("/rest/v1/rpc/mfc_verify", { code: info.code })
    : row?.status === "Аннулирована"
      ? "revoked"
      : row
        ? "imported"
        : null;
  if (viewer?.id !== me?.id) return;
  const [title, state, text] =
    status === "issued"
      ? ["Выдача зарегистрирована", "valid", "В общем реестре есть действующая запись."]
      : status === "revoked"
        ? ["Справка аннулирована", "invalid", "В общем реестре выдача аннулирована."]
        : status === "imported"
          ? [
              "Запись перенесена",
              "unknown",
              "Источник — импортированный архив. Требуется дополнительная сверка.",
            ]
          : ["Запись не найдена", "unknown", "Сверить документ по этому коду не удалось."];
  show(
    "Сверка с реестром",
    `<div class="check-state ${state}">${icon(state === "valid" ? "circle-check" : state === "invalid" ? "circle-alert" : "file-search", 48)}
 <h3>${title}</h3><p>${text}</p>
 ${row && status ? `<div class="match-summary"><strong>${e(row.template.title)}</strong><small>№ ${e(row.id)} · ${dateRU(row.date)}</small></div>` : ""}
 <small>Код подтверждает только статус записи в этой системе. Сравните текст с сохранённым бланком. Система не подключена к государственным реестрам.</small>
 <div class="actions bottom">${viewer ? btn("verify", "Другой QR-код", "qr") : ""}${row && status ? btn("matched", "Открыть бланк", "file-text", "primary", row.id) : btn("close", viewer ? "Закрыть" : "Ко входу", "arrow-right", "primary")}</div></div>`,
  );
}
function checkFragment() {
  if (!location.hash.startsWith("#verify=")) return;
  const url = location.href;
  if (me) history.replaceState(null, "", location.pathname + location.search);
  verifyLink(url).catch((err) => show("Проверка документа", "<p>" + e(err.message) + "</p>"));
}
window.addEventListener("hashchange", checkFragment);
