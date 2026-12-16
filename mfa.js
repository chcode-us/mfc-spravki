"use strict";
// TOTP secrets only live in the enrollment dialog; never persist them or use a remote QR service.
let mfaContext = null;
let mfaFactors = [];
let mfaEnrollment = null;
let mfaUiSerial = 0;
let mfaWorking = false;
const mfaCodeField = () => field("Код из приложения", "code", "", "text", 'required inputmode="numeric" pattern="[0-9]{6}" minlength="6" maxlength="6" autocomplete="one-time-code"', "6 цифр");
function normalizedSession(value) {
  ensure(value?.access_token && value?.refresh_token, "Не удалось подтвердить сеанс. Войдите заново.");
  return { ...value, expires_at: value.expires_at || Math.floor(Date.now() / 1000) + (value.expires_in || 3600) };
}
function assurance() {
  try { return JSON.parse(atob(session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal; }
  catch { return "aal1"; }
}
async function userFactors() {
  const token = await access();
  const user = await request("/auth/v1/user", undefined, token, "GET");
  ensure(session?.access_token === token, "Сеанс изменился. Повторите вход.");
  return (user.factors || []).filter((f) => f.factor_type === "totp");
}
async function requireMfa(context = {}, force = false) {
  const factors = (await userFactors()).filter((f) => f.status === "verified");
  if (!force && (!factors.length || assurance() === "aal2")) return false;
  ensure(factors.length, "Не удалось найти подключённый аутентификатор. Войдите заново.");
  mfaContext = context;
  mfaFactors = factors;
  // Hide all cached protected data before showing an AAL1 challenge, including restored tabs.
  readSerial++;
  me = db = null;
  personalData = {};
  activeDraft = pendingDraft = null;
  clearTimeout(saveTimer);
  try { sessionStorage.removeItem(sessionKey); } catch { /* Storage is optional. */ }
  login();
  document.title = "Подтверждение входа · МФЦ";
  $(".signin").innerHTML = `<span class="security-label">Второй шаг</span><h2>Подтвердите вход</h2><p>Откройте подключённое приложение-аутентификатор и введите текущий код.</p><form id="mfa-login">${factors.length > 1 ? select("Аутентификатор", "factor", factors.map((f) => [f.id, f.friendly_name || "Аутентификатор"])) : ""}${mfaCodeField()}${submit("Подтвердить вход", "lock-keyhole")}${btn("mfa-back", "Вернуться ко входу", "arrow-left", "plain")}</form><p class="security-note">Код меняется каждые 30 секунд. Если код не подходит, проверьте автоматическую настройку времени на телефоне.</p>`;
  $("#mfa-login [name=code]").focus();
  return true;
}
async function verifyMfa(factor, code) {
  ensure(/^[0-9]{6}$/.test(code), "Введите шестизначный код из приложения.");
  const prior = session;
  const token = await access();
  const challenge = await request(`/auth/v1/factors/${encodeURIComponent(factor)}/challenge`, {}, token);
  const verified = await request(`/auth/v1/factors/${encodeURIComponent(factor)}/verify`, { challenge_id: challenge.id, code }, token);
  ensure(session === prior || session?.access_token === token, "Сеанс изменился. Повторите вход.");
  session = normalizedSession(verified);
  lastActive = Date.now();
  persistSession();
}
async function completeMfaLogin(d) {
  const context = mfaContext;
  ensure(context, "Войдите заново.");
  const factor = mfaFactors.find((f) => f.id === (d.factor || mfaFactors[0]?.id));
  ensure(factor, "Выберите аутентификатор.");
  await verifyMfa(factor.id, d.code);
  await syncData();
  if (context.login) {
    if (context.remember) localStorage.setItem(key + "-login", context.login);
    else localStorage.removeItem(key + "-login");
  }
  mfaContext = null;
  mfaFactors = [];
  navigate(context.screen);
  checkFragment();
  notify("Вход подтверждён");
}
function forgetMfa() {
  mfaUiSerial++;
  mfaContext = mfaEnrollment = null;
  mfaFactors = [];
  document.querySelectorAll(".mfa-secret,.mfa-qr").forEach((el) => el.replaceChildren());
}
async function authenticatorSettings() {
  const serial = ++mfaUiSerial;
  show("Аутентификатор", '<p role="status">Проверяем настройки защиты…</p>');
  const factors = await userFactors();
  if (serial !== mfaUiSerial || !modal.open || !me) return;
  mfaFactors = factors;
  const verified = factors.filter((f) => f.status === "verified");
  show("Аутентификатор", `<section class="security-panel"><span class="badge ${verified.length ? "" : "printed"}">${verified.length ? "Подключён" : "По желанию"}</span><h3>${verified.length ? "Вход защищён вторым фактором" : "Дополнительная защита входа"}</h3><p>${verified.length ? "После пароля понадобится код с вашего телефона." : "Подключите Google Authenticator, Яндекс Ключ или другое приложение с кодами TOTP. Обычный вход сохранится, пока вы сами не подтвердите подключение."}</p></section>${verified.map((f) => `<div class="security-factor"><div><strong>${e(f.friendly_name || "Аутентификатор")}</strong><small>Подтверждённое устройство</small></div>${btn("mfa-disable", "Отключить", "", "plain red", f.id)}</div>`).join("")}${factors.filter((f) => f.status !== "verified").map((f) => `<div class="security-factor"><span>Незавершённое подключение</span>${btn("mfa-discard", "Удалить", "", "plain", f.id)}</div>`).join("")}<p class="security-note">Перед сменой телефона перенесите коды или добавьте второй аутентификатор. Сохраните доступ к приложению: при потере устройства потребуется помощь владельца системы.</p><div class="actions bottom">${btn("profile", "Назад")}${btn("mfa-enroll", verified.length ? "Добавить устройство" : "Подключить", "plus", "primary")}</div>`);
}
async function enrollAuthenticator() {
  const owner = me?.id;
  ensure(owner, "Войдите заново.");
  const serial = mfaUiSerial;
  const token = await access();
  const factor = await request("/auth/v1/factors", { factor_type: "totp", friendly_name: "МФЦ · " + new Date().toLocaleString("ru-RU"), issuer: "MFC" }, token);
  if (owner !== me?.id || !modal.open || serial !== mfaUiSerial) {
    await request(`/auth/v1/factors/${encodeURIComponent(factor.id)}`, undefined, token, "DELETE").catch(() => {});
    return;
  }
  mfaEnrollment = { id: factor.id, owner };
  ensure(factor.totp?.uri?.startsWith("otpauth://totp/") && factor.totp.secret, "Не удалось получить QR. Закройте окно и повторите подключение.");
  const qr = qrcode(0, "M");
  qr.addData(factor.totp.uri);
  qr.make();
  show("Подключить аутентификатор", `<p>1. В приложении на телефоне выберите добавление аккаунта и отсканируйте QR.</p><div class="mfa-qr" aria-label="QR подключения аутентификатора">${qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true })}</div><details><summary>Ввести ключ вручную</summary><code class="mfa-secret">${e(factor.totp.secret)}</code></details><p>2. Введите код с телефона, чтобы завершить подключение.</p><form id="mfa-enrollment">${mfaCodeField()}<div class="actions bottom">${btn("close", "Отмена")}${submit("Подключить", "check")}</div></form><p class="security-note">QR и ключ относятся только к вашей учётной записи. Подключение включится после подтверждения кода.</p>`);
  $("#mfa-enrollment [name=code]").focus();
}
async function confirmEnrollment(d) {
  const pending = mfaEnrollment;
  ensure(pending?.owner === me?.id, "Начните подключение заново.");
  await verifyMfa(pending.id, d.code);
  mfaEnrollment = null;
  $(".mfa-secret")?.replaceChildren();
  $(".mfa-qr")?.replaceChildren();
  await authenticatorSettings();
  notify("Аутентификатор подключён. Следующий вход потребует код.");
}
function disableAuthenticator(id) {
  const factor = mfaFactors.find((f) => f.id === id && f.status === "verified");
  ensure(factor, "Обновите настройки аутентификатора.");
  show("Отключить аутентификатор", `<p>Введите новый код из «${e(factor.friendly_name || "Аутентификатор") }», чтобы подтвердить отключение этого устройства.</p><form id="mfa-disable" data-factor="${e(id)}">${mfaCodeField()}<div class="actions bottom">${btn("mfa-settings", "Отмена")}${submit("Отключить устройство", "check")}</div></form>`);
}
async function confirmDisable(d, id) {
  ensure(mfaFactors.some((f) => f.id === id && f.status === "verified"), "Обновите настройки аутентификатора.");
  await verifyMfa(id, d.code);
  await request(`/auth/v1/factors/${encodeURIComponent(id)}`, undefined, await access(), "DELETE");
  // Downgrade the session only when Auth confirms the factor has been removed.
  session.expires_at = 0;
  await access();
  await authenticatorSettings();
  notify("Устройство отключено");
}
async function mfaAction(action, id) {
  if (!action.startsWith("mfa-")) return false;
  if (mfaWorking) return true;
  mfaWorking = true;
  try {
    switch (action) {
      case "mfa-settings": await authenticatorSettings(); break;
      case "mfa-enroll": await enrollAuthenticator(); break;
      case "mfa-disable": disableAuthenticator(id); break;
      case "mfa-discard":
        ensure(mfaFactors.some((f) => f.id === id && f.status !== "verified"), "Обновите настройки защиты.");
        await request(`/auth/v1/factors/${encodeURIComponent(id)}`, undefined, await access(), "DELETE");
        await authenticatorSettings();
        break;
      case "mfa-back": endSession(); login(); break;
    }
  } finally { mfaWorking = false; }
  return true;
}
document.addEventListener("DOMContentLoaded", () => {
  document.querySelector("#modal").addEventListener("close", () => {
    mfaUiSerial++;
    const pending = mfaEnrollment;
    mfaEnrollment = null;
    document.querySelectorAll(".mfa-secret,.mfa-qr").forEach((el) => el.replaceChildren());
    if (pending && pending.owner === me?.id && session) {
      request(`/auth/v1/factors/${encodeURIComponent(pending.id)}`, undefined, session.access_token, "DELETE").catch(() => {});
    }
  });
});
