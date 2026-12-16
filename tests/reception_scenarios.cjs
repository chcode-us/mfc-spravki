const path = require('node:path');
module.exports = async function checkReception({page,context,state,users,signIn,assert,artifacts}) {
  const tickets = [];
  await context.route('**/rest/v1/rpc/mfc_queue',async route=>{
    const {op,p} = route.request().postDataJSON();
    let result;
    if(op==='list') result=tickets;
    else if(op==='issue') {
      result={id:crypto.randomUUID(),number:tickets.length+1,issuer:users[0].id,status:'waiting',
        purpose:p.purpose,service_day:'2026-12-16',created_at:new Date().toISOString()};
      tickets.push(result);
    } else if(op==='call') {
      result=tickets.find(t=>t.status==='waiting');
      Object.assign(result,{status:'called',assignee:users[0].id,desk:'04'});
    } else {
      result=tickets.find(t=>t.id===p.id);
      result.status=op==='cancel'?'cancelled':op;
    }
    await route.fulfill({json:result,headers:{'Access-Control-Allow-Origin':'*'}});
  });
  const click=a=>page.locator('[data-action="ticket-'+a+'"]').first().click();
  state.archiveOnly=true;
  await signIn(page,'operator');
  assert.deepEqual(await page.locator('header nav button').evaluateAll(nodes=>nodes.map(n=>n.dataset.id)),['archive']);
  await page.locator('[data-action=exit]').click();
  users[0].role='registrar';
  await signIn(page,'operator');
  await page.getByText('Регистратура временно закрыта').waitFor();
  state.archiveOnly=false;
  await page.reload();
  await page.locator('[data-action=ticket-issue]').waitFor();
  await page.setViewportSize({width:375,height:820});
  await click('issue');
  await page.locator('#modal .ticket-slip').waitFor();
  assert.equal(await page.locator('.ticket-slip strong').innerText(),'П-001');
  const nativePrint=page.waitForFunction(()=>window.__ticketPrint);
  await page.evaluate(()=>window.print=()=>window.__ticketPrint=true);
  await click('print'); await nativePrint;
  await page.emulateMedia({media:"print"});
  const buf=await page.pdf({preferCSSPageSize:true,path:path.join(artifacts,'ticket.pdf')});
  const pdfPath=require.resolve('pdfjs-dist/legacy/build/pdf.mjs');
  const {getDocument}=await import(require('node:url').pathToFileURL(pdfPath));
  const pdf=await getDocument({data:new Uint8Array(buf),useSystemFonts:true}).promise;
  assert.equal(pdf.numPages,1);
  const words=(await (await pdf.getPage(1)).getTextContent()).items.map(i=>i.str).join(' ');
  const compact = words.replace(/\s/g,'');
  assert.ok(compact.includes('П-001') && compact.includes('Первичнаяпроверка'),words);
  assert.ok(!words.includes('Распечатать') && !words.includes('Обновить'),words);
  await pdf.destroy();
  await page.emulateMedia({media:"screen"});
  await page.keyboard.press('Escape');
  await page.getByLabel('Сверка оригиналов',{exact:true}).check();
  await click('issue'); await page.locator('.ticket-slip').waitFor(); await page.keyboard.press('Escape');
  await page.locator('#ticket-search').fill('002');
  assert.equal(await page.locator('.queue-table tbody tr').count(),1);
  assert.ok((await page.locator('.queue-table tbody').innerText()).includes('Сверка оригиналов'));
  await page.locator('#ticket-search').fill('');
  await click('cancel'); await page.locator('[data-action=confirm]').click();
  await page.getByText('Отменён',{exact:true}).waitFor();
  await page.locator('#ticket-filters [data-id=closed]').click();
  assert.equal(await page.locator('.queue-table tbody tr').count(),1);
  assert.equal(await page.locator('.queue-table .cancelled').count(),1);
  await page.screenshot({path:path.join(artifacts,'reception-mobile.png')});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.locator('[data-action=exit]').click();
  users[0].role='operator';
  await signIn(page,'operator');
  await page.locator('header nav [data-id=queue]').click();
  await click('call'); await page.locator('[data-action=ticket-accepted]').waitFor();
  assert.equal(await page.locator('[data-action=ticket-call]').isDisabled(),true);
  await click('accepted'); await page.locator('.ticket-status.accepted').waitFor();
  assert.equal(await page.locator('[data-action=ticket-call]').isDisabled(),true);
};
