"use strict";
const trustedKey = "mfc-spravki:trusted-device:v1";
function trustedBrowser() {
  try {
    const saved = JSON.parse(localStorage.getItem(trustedKey));
    if (saved?.until > Date.now() && /^[0-9a-f]{64}$/.test(saved.device)) return saved;
  } catch { /* Password sign-in works without persistent storage. */ }
  return null;
}
const hexBytes = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");

function chooseLogin(method, focus = true) {
  const code = method === "code";
  const saved = trustedBrowser();
  $("#login").hidden = code;
  $("#device-panel").hidden = !code;
  for (const button of $$(".login-choice button")) button.setAttribute("aria-pressed", String(button.dataset.id === method));
  if (code) {
    $("#device-panel").innerHTML = saved
      ? `<p>Для входа как <strong>${e(saved.login)}</strong> введите код с телефона.</p><form id="device-login">${mfaCodeField()}${submit("Войти по коду", "arrow-right")}</form>`
      : `<p>Для первого входа на этом устройстве нужен пароль. Затем в профиле подключите аутентификатор и нажмите «Доверять этому браузеру».</p>${btn("choose-login", "Войти с паролем", "key-round", "primary", "password")}`;
  }
  if (focus) (code ? $("#device-login input") || $("#device-panel button") : $("#login [name=login]"))?.focus();
}

async function trustBrowser() {
  const owner = me;
  ensure(owner && assurance() === "aal2", "Подтвердите вход с аутентификатором.");
  const factors = (await userFactors()).filter(f => f.status === "verified");
  ensure(factors.length, "Подключите аутентификатор в профиле.");
  show("Доверять этому браузеру?", `<p>В течение 30 дней вы сможете входить по коду с телефона. Включайте этот способ только на своём устройстве.</p><form id="trust-browser">${select("Аутентификатор для входа", "factor", factors.map(f => [f.id, f.friendly_name || "Аутентификатор"]))}<div class="actions bottom">${btn("close","Отмена")}${submit("Доверять браузеру")}</div></form>`);
}

async function saveTrustedBrowser(factor) {
  const owner = me;
  const device = hexBytes(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(device));
  await rpc("trust_device", {device_hash:hexBytes(new Uint8Array(digest)),factor_id:factor});
  ensure(owner === me);
  localStorage.setItem(trustedKey, JSON.stringify({device,login:owner.login,until:Date.now()+30*86400000}));
  profile();
  notify("Вход по коду включён на этом устройстве");
}

async function deviceLogin(code) {
  const saved = trustedBrowser();
  ensure(saved, "Срок доверия истёк. Войдите с паролем.");
  await busyTask("Проверяем код из приложения…", async () => {
    const response = await request("/functions/v1/mfc-device-login", {device:saved.device,code});
    session = normalizedSession(response);
    try {
      ensure(assurance() === "aal2", "Войдите заново.");
      await syncData();
      lastActive = Date.now();
      navigate();
      checkFragment();
    } catch (error) {
      endSession();
      throw error;
    }
  });
}
