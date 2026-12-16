"use strict";
const ticketLabels = {
  waiting: "Ожидает", called: "У окна", accepted: "Проверка пройдена",
  correction: "Нужны исправления", cancelled: "Отменён",
};
const ticketPurposes = ["Первичная проверка", "Повторная проверка", "Сверка оригиналов"];
const ticketNumber = (t) => "П-" + String(t.number).padStart(3, "0");
let ticketRows = [], ticketRead = 0;
function queuePage() {
  const registrar = me.role === "registrar";
  $("#main").innerHTML = heading(registrar ? "Регистратура" : "Очередь на проверку", "Талоны на проверку документов") +
    '<section class="queue-desk"><img src="./assets/reception.jpg" alt="" width="800" height="533"><div>' +
    (registrar ? select("Цель обращения", "purpose", ticketPurposes) + btn("ticket-issue","Выдать талон","plus","primary") :
      admin() ? "<h2>Работа окон</h2><p>Следите за вызовами и результатами проверки.</p>" :
      "<h2>Приём посетителей</h2>" + btn("ticket-call","Вызвать следующего","arrow-right","primary")) +
    '</div></section><div class="queue-head"><h2>Талоны</h2>' + btn("ticket-list","Обновить","refresh-cw") +
    '</div><div id="ticket-list" aria-live="polite">Загрузка очереди…</div>';
  ticketRows = [];
  refreshTickets().catch(report);
}
async function refreshTickets() {
  const list = $("#ticket-list");
  if (!list) return;
  const serial = ++ticketRead;
  let rows;
  try { rows = await rpc("queue", {op:"list"}); }
  catch (err) {
    if (list.isConnected && serial === ticketRead) list.textContent = "Не удалось обновить очередь. Нажмите «Обновить».";
    throw err;
  }
  if (!list.isConnected || serial !== ticketRead) return;
  ticketRows = rows;
  const active = rows.find(t => t.assignee === me.id && t.status === "called");
  const call = $('[data-action="ticket-call"]');
  if (call) call.disabled = !!active || !rows.some(t => t.status === "waiting");
  const order = t => t.id === active?.id ? 0 : t.status === "called" ? 1 : t.status === "waiting" ? 2 : 3;
  const sorted = rows.slice().sort((a,b) => order(a)-order(b) || (order(a)===3 ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at)) || a.number-b.number);
  list.innerHTML = sorted.length ? '<div class="table-wrap queue-table"><table><thead><tr><th>Талон</th><th>Цель обращения</th><th>Статус</th><th>Окно</th><th>Действия</th></tr></thead><tbody>' + sorted.map(t => {
    const mine = me.role === "registrar" && t.issuer === me.id;
    const actions = (mine ? btn("ticket-show","Бланк","printer","",t.id) : "") +
      (mine && t.status === "waiting" ? btn("ticket-cancel","Отменить","","",t.id) : "") +
      (t.id === active?.id ? btn("ticket-accepted","Проверка пройдена","check","primary",t.id) + btn("ticket-correction","Нужны исправления","","",t.id) : "");
    return '<tr><td data-label="Талон"><strong>'+e(ticketNumber(t))+'</strong><small>'+e(dateRU(t.service_day))+' · '+e(new Date(t.created_at).toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Samara"}))+'</small></td><td data-label="Цель">'+e(t.purpose)+'</td><td data-label="Статус"><span class="ticket-status '+e(t.status)+'">'+e(ticketLabels[t.status])+'</span></td><td data-label="Окно">'+e(t.desk || "—")+'</td><td data-label="Действия"><div class="actions tight">'+(actions || "—")+'</div></td></tr>';
  }).join("") + "</tbody></table></div>" : empty("Очередь пуста","Здесь появятся выданные в регистратуре талоны.");
}
function ticketSlip(t) {
  show("Талон на проверку", '<article class="ticket-slip"><img src="./assets/mark.svg" width="36" alt="МФЦ"><h3>Проверка документов</h3><strong>'+e(ticketNumber(t))+'</strong><p>'+e(t.purpose)+'</p><time>'+e(dateRU(t.service_day))+'</time></article><div class="actions bottom">'+btn("ticket-print","Распечатать талон","printer","primary")+'</div>');
}
async function ticketAction(op,id) {
  if (op === "list") return refreshTickets();
  if (op === "print") return window.print();
  if (op === "show") {
    const t = ticketRows.find(r => r.id === id);
    if (t) ticketSlip(t);
    return;
  }
  if (op === "cancel") {
    confirmBox("Отменить талон?","Посетитель будет снят с очереди.","Отменить талон",() => changeTicket("cancel",{id}));
    return;
  }
  if (op === "issue") {
    // Retain the same request after a lost response, including a tab reload.
    const key = "mfc:pending-ticket:" + me.id;
    const pending = JSON.parse(sessionStorage.getItem(key) || "null") || {request:uid(),purpose:$('[name="purpose"]').value};
    sessionStorage.setItem(key,JSON.stringify(pending));
    await changeTicket(op,pending,() => sessionStorage.removeItem(key));
  } else await changeTicket(op,{id});
}
async function changeTicket(op,p,committed) {
  writing++;
  try {
    const t = await rpc("queue",{op,p});
    committed?.();
    if (op === "issue") ticketSlip(t);
    notify(op === "issue" ? "Выдан талон " + ticketNumber(t) : ticketNumber(t) + " · " + ticketLabels[t.status]);
    await refreshTickets();
  } finally { writing--; }
}
