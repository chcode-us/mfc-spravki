"use strict";

const googleFlowKey = "mfc-spravki:google-pkce";
const googleReturn = () => new URL("./", location.href).href;
const googleIdentity = user => user?.identities?.find(identity => identity.provider === "google");

function googleButton(link = false) {
  const action = link ? "google-link" : "google-login";
  return `<div class="google-entry">
    <button type="button" data-action="${action}" disabled>${link ? "Привязать аккаунт Google" : "Войти через Google"}</button>
    <small role="status"></small>
  </div>`;
}

async function checkGoogle(container, link = false) {
  if (!container) return;
  const button = container.querySelector("button");
  const status = container.querySelector("small");
  try {
    const config = await request("/auth/v1/settings", undefined, null, "GET");
    if (!config?.external?.google) {
      if (!link) container.hidden = true;
      status.textContent = "Вход через Google пока не подключён в этом центре.";
      return;
    }
    if (link) {
      const user = await request("/auth/v1/user", undefined, await access(), "GET");
      if (googleIdentity(user)) {
        button.hidden = true;
        status.textContent = "Аккаунт Google привязан.";
        return;
      }
    }
    button.disabled = false;
  } catch {
    status.textContent = "Не удалось проверить доступность Google. Обновите страницу.";
  }
}

function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

async function startGoogle(link, button) {
  const owner = me?.id;
  ensure(link === !!owner, "Откройте страницу заново.");
  button.disabled = true;
  try {
    if (link) await flushDraft();
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const params = new URLSearchParams({
      provider: "google",
      prompt: "select_account",
      redirect_to: googleReturn(),
      code_challenge: base64Url(new Uint8Array(hash)),
      code_challenge_method: "s256",
    });
    let destination;
    if (link) {
      params.set("skip_http_redirect", "true");
      const response = await request("/auth/v1/user/identities/authorize?" + params, undefined, await access(), "GET");
      destination = new URL(response.url);
      ensure(destination.origin === "https://accounts.google.com", "Проверьте настройки входа Google.");
    } else {
      destination = new URL(endpoint + "/auth/v1/authorize?" + params);
    }
    if (!button.isConnected || me?.id !== owner || (link && !modal.open)) return;
    sessionStorage.setItem(googleFlowKey, JSON.stringify({
      verifier, owner, started: Date.now(), screen: link ? page : undefined,
      fragment: location.hash.startsWith("#verify=") ? location.hash : "",
    }));
    location.assign(destination.href);
  } finally {
    button.disabled = false;
  }
}

async function googleCallback(saved) {
  const url = new URL(location.href);
  const code = url.searchParams.get("code");
  const cancelled = url.searchParams.has("error") || url.hash.startsWith("#error=");
  if (!code && !cancelled) return false;
  history.replaceState(null, "", googleReturn());
  const flow = JSON.parse(sessionStorage.getItem(googleFlowKey));
  sessionStorage.removeItem(googleFlowKey);
  ensure(flow?.verifier && Date.now() - flow.started < 10 * 60 * 1000, "Время входа через Google истекло. Повторите вход.");
  ensure(!cancelled && code, "Вход через Google отменён или не подтверждён.");
  if (flow.owner) {
    ensure(saved?.auth && Date.now() - saved.lastActive < idleLimit, "Войдите заново для проверки привязки.");
  }
  const result = await request("/auth/v1/token?grant_type=pkce", {auth_code:code, code_verifier:flow.verifier});
  const {access_token, refresh_token, expires_in, expires_at} = result;
  // Only persist the app session. Provider credentials stay out of browser storage.
  session = normalizedSession({access_token, refresh_token, expires_in, expires_at});
  try {
    ensure(googleIdentity(result.user) && (!flow.owner || result.user.id === flow.owner),
      "Не удалось подтвердить привязку к профилю сотрудника.");
    if (flow.fragment) history.replaceState(null, "", googleReturn() + flow.fragment);
    if (await requireMfa({screen:flow.screen})) return true;
    await syncData();
    lastActive = Date.now();
    navigate(flow.screen);
    checkFragment();
    if (flow.owner) notify("Аккаунт Google привязан");
    return true;
  } catch (error) {
    endSession();
    throw error;
  }
}
