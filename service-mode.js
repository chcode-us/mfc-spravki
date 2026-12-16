"use strict";
// Keep the public rollout archive-only until maintenance is explicitly lifted.
let archiveOnly = true;
const maintenanceNotice = '<aside class="maintenance-note" role="note"><strong>Технические работы</strong><span>Доступен архив «МоиДокументы». Войдите, чтобы найти или распечатать документ.</span></aside>';

async function refreshLoginNotice() {
  const box = document.getElementById("service-notice");
  try {
    const locked = await request("/rest/v1/rpc/mfc_service_mode",{});
    if (box?.isConnected && typeof locked === "boolean") {
      archiveOnly = locked;
      box.innerHTML = locked ? maintenanceNotice : "";
    }
  } catch { /* The authenticated read checks the mode again after sign-in. */ }
}
