/* Isolated integration and PDF regression checks. All cloud requests are mocked;
 * no production profiles, documents or passwords are used by this test. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const artifacts = path.resolve(process.env.MFC_ARTIFACTS || path.join(root, 'test-results'));
fs.mkdirSync(artifacts, { recursive: true });
const catalog = vm.runInNewContext(fs.readFileSync(path.join(root, 'forms.js'), 'utf8') + ';catalog;');
const users = ['operator', 'admin'].map((role, i) => ({ id:`10000000-0000-4000-8000-00000000000${i}`, login:role, role, name:i ? 'Тестовый Администратор' : 'Тестовый Сотрудник', job:'Специалист', desk:i ? '' : '04', blocked:false }));
const office = { name:'Тестовый центр', address:'Тестовый адрес', contacts:'Тестовые контакты', details:'Тестовые реквизиты', post:'Руководитель', head:'Тестовый Руководитель' };
const today = new Date().toLocaleDateString('en-CA');
const valueFor = (f) => f.type === 'table' ? [f.options.map(() => 'ТЕСТОВАЯ ЯЧЕЙКА')] : f.type === 'date' ? '2000-01-01' : f.type === 'select' ? f.options[0] : ['integer','number'].includes(f.type) ? '12' : f.type === 'time' ? '12:00' : 'Тестовое значение';
const record = (t = catalog[0], id = '001-26-1234ABCD') => ({ id, applicant:'Тестовый Заявитель', date:today, created:new Date().toISOString(), template:structuredClone(t), office, values:t.fields.map(valueFor), staff:users[0].id, name:users[0].name, job:users[0].job, desk:'04', status:'Выдана', signature:'paper', token:'20000000-0000-4000-8000-000000000001' });
const state = { archiveOnly:false, templates:structuredClone(catalog), offices:[office,office,office], users, records:[record()], rev:1, configRev:1 };
const personal = new Map(users.map((u) => [u.id, {}]));
const reservations = new Map();
let reservationCount = 0;
let restorePayload;
let temporaryReadFailure = false;
let deniedRead = false;
let passwordLogins = 0;
let refreshes = 0;
const errors = [];
const staticServer = http.createServer((req,res) => {
  let url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  if (!url.startsWith('/mfc-spravki/')) { res.writeHead(404); res.end(); return; }
  url = url.slice('/mfc-spravki/'.length) || 'index.html';
  const file = path.resolve(root, url);
  if (!file.startsWith(root + path.sep)) {res.writeHead(403);res.end();return;}
  const mime = { '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.html':'text/html', '.woff2':'font/woff2' };
  fs.readFile(file, (err, body) => { res.writeHead(err ? 404 : 200, {'Content-Type':mime[path.extname(file)] || 'application/octet-stream'});res.end(err ? '' : body); });
});
async function mock(route) {
  const req = route.request();
  const url = new URL(req.url());
  if (req.method() === 'OPTIONS') return route.fulfill({ status:204, headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'} });
  const data = req.postDataJSON() || {};
  const owner = req.headers().authorization?.includes('admin-token') ? users[1] : users[0];
  const send = (json, status = 200) => route.fulfill({status, json, headers:{'Access-Control-Allow-Origin':'*'}});
  const op = url.pathname.split('/').pop();
  await new Promise((resolve) => setTimeout(resolve, 35));
  if (url.pathname.includes('/token')) { const isAdmin=data.email?.startsWith('admin@')||data.refresh_token==='admin-refresh'; if(url.search.includes('refresh_token'))refreshes++;else passwordLogins++;return send({access_token:isAdmin?'admin-token':'operator-token',refresh_token:isAdmin?'admin-refresh':'operator-refresh',expires_at:Math.floor(Date.now()/1000)+3600}); }
  if (url.pathname.includes('/logout')) return send({});
  if (url.pathname === '/auth/v1/settings') return send({external:{google:false}});
  if (url.pathname === '/auth/v1/user') return send({id:owner.id,factors:[]});
  if (op === 'mfc_read') { if(temporaryReadFailure){temporaryReadFailure=false;return send({message:'temporary'},503);}if(deniedRead)return send({message:'MFC_DENIED'},403);return send(data.scope === 'audit' ? [] : {...state, users:owner.role === 'admin' ? users : [owner], me:owner.id, role:owner.role, personal:personal.get(owner.id)}); }
  if (op === 'mfc_personal') { const store = personal.get(owner.id); if(data.v === null) delete store[data.k];else store[data.k]=data.v; return send(true); }
  if (op === 'mfc_reserve_number') {
    const key = owner.id + data.request_id;
    const prev = reservations.get(key);
    if (!prev || prev.date !== data.issue_date) reservations.set(key,{date:data.issue_date,id:`${state.templates.find(t=>t.id===data.template_id).num.replace(/^МФЦ-/,'')}-${data.issue_date.slice(2,4)}-${(++reservationCount).toString(16).padStart(8,'0').toUpperCase()}`});
    return send(reservations.get(key).id);
  }
  if (op === 'mfc_write') {
    if(data.op === 'issue') {
      const p = data.p; const id = reservations.get(owner.id+p.request)?.id;
      const r = {...record(p.template,id), applicant:p.applicant, date:p.date, values:p.values, signature:p.signature};
      state.records.unshift(r); state.rev++; delete personal.get(owner.id)['draft:'+p.request]; return send({id});
    }
    if (['templates','offices'].includes(data.op)) {state[data.op]=data.p.data;state.configRev++;return send({});}
    if (data.op === 'import') { let count=0; for(const r of data.p.records)if(!state.records.some(x=>x.id===r.id)){state.records.push(r);count++;}return send({count}); }
  }
  if (op === 'mfc_document') {
    const r = state.records.find((r) => r.id === data.p.id);
    if (data.op === 'printed') Object.assign(r,{printedAt:new Date().toISOString(),printCount:(r.printCount||0)+1,printedByName:owner.name});
    if (data.op === 'revoke') Object.assign(r,{status:'Аннулирована',revocationReason:data.p.reason});
    if (data.op === 'restore') r.status='Выдана';
    return send({id:r.id});
  }
  if (op === 'mfc_backup') return send({format:'mfc-database-2',...state,personal:[],audit:[]});
  if (op === 'mfc-staff') {
    if (data.action === 'restore') { restorePayload=data.data; return send({records:0,templates:0,users:0}); }
    if (data.action === 'add') users.push({...data.details,id:crypto.randomUUID(),blocked:false});
    if (data.action === 'edit') Object.assign(users.find(u=>u.id===data.id),data.details);
    if (['block','unblock'].includes(data.action)) users.find(u=>u.id===data.id).blocked=data.action==='block';
    return send({ok:true});
  }
  if (op === 'mfc_verify') return send('issued');
  if(url.pathname.endsWith('/mfc_service_mode')) return send(false);
  throw Error('Unexpected mocked request '+url.pathname);
}
async function signIn(page, role) {
  await page.goto(base);
  await page.locator('#preloader').waitFor({state:'detached'});
  await page.locator('[name=login]').fill(role);
  await page.locator('#pass').fill('MockPassword123!');
  await page.locator('#login [type=submit]').click();
  await page.locator('header').waitFor();
  await page.locator('.loading').waitFor({state:'detached'});
}
let base;
let browser;
(async () => {
  await new Promise(resolve=>staticServer.listen(0,'127.0.0.1',resolve));
  base = `http://127.0.0.1:${staticServer.address().port}/mfc-spravki/`;
  browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:!process.env.MFC_NATIVE_PRINT});
  const context = await browser.newContext({locale:'ru-RU',viewport:{width:1440,height:1000},acceptDownloads:true});
  await context.route('https://lffetyshtimphkpichjc.supabase.co/**',mock);
  context.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));
  const page = await context.newPage();
  if(process.env.MFC_RECEPTION_ONLY) {
    await require('./reception_scenarios.cjs')({page,context,state,users,signIn,assert,artifacts});
    assert.deepEqual(errors,[]); console.log('Reception browser flows and ticket PDF passed'); return;
  }
  await signIn(page,'operator');
  await require('./check_archive_tools.cjs')(page,assert,state);
  await page.evaluate(()=>navigate('issue'));
  await page.reload();await page.locator('header').waitFor();await page.locator('#preloader').waitFor({state:'detached'});
  assert.equal(passwordLogins,1,'reload must not require another password login');
  assert.equal(await page.evaluate(()=>me.role),'operator');
  await page.locator('nav [data-id=archive]').click();await page.locator('#archive').waitFor();
  await page.reload();await page.locator('#archive').waitFor();
  await page.evaluate(()=>{session.expires_at=0;persistSession();});
  await page.reload();await page.locator('#archive').waitFor();assert.equal(refreshes,1);
  temporaryReadFailure=true;
  await page.reload();await page.locator('[data-action=resume-session]').waitFor();
  assert.equal(await page.evaluate(()=>!!savedSession()),true,'network failure must retain recovery session');
  await page.locator('[data-action=resume-session]').click();await page.locator('#archive').waitFor();
  await page.locator('nav [data-id=issue]').click();await page.locator('[data-action=fill]').first().waitFor();
  if(process.env.MFC_NATIVE_ONLY) {
    await page.evaluate(async(r)=>{navigate('archive');printMode='half';await preview(r);document.title='МФЦ · Проверка печати половины A4';setTimeout(()=>window.print(),300);},record(catalog[64],'TEST-PRINT-A4'));
    console.log('NATIVE_PRINT_READY');
    for(let i=0;i<300&&!fs.existsSync(path.join(artifacts,'native-review-complete'));i++)await new Promise(resolve=>setTimeout(resolve,1000));
    return;
  }
  assert.equal(await page.locator('.form-card,.cards article,.cards > *').count()>0,true);
  await page.locator('.switches [data-id="Стоматология"]').click();
  const dentalIds = await page.locator('.cards [data-action=fill]').evaluateAll(nodes=>nodes.map(el=>el.dataset.id));
  assert.deepEqual(dentalIds,['40','66','67','68','69','70','71','72','73','74','75','76']);
  await page.locator('#search').fill('ортодонт');
  assert.equal(await page.locator('.cards [data-action=fill]').count(),1);
  await page.locator('#search').fill('');
  await page.locator('.switches [data-id=""]').click();
  await page.screenshot({path:path.join(artifacts,'catalog.png'),fullPage:true});
  await page.locator('[data-action=fill]').first().click();
  await page.waitForFunction(()=>document.querySelector('#number-preview')?.dataset.number);
  const firstNumber = await page.locator('#number-preview').innerText();
  const peopleResult=await page.evaluate(()=>{
    const r=structuredClone(db.records[0]);const duplicate=structuredClone(r);duplicate.id='DUPLICATE';duplicate.applicant='  тестовый   заявитель  ';duplicate.created=new Date(Date.parse(r.created)+1000).toISOString();
    const other=structuredClone(r);other.id='HOMONYM';other.values[other.template.fields.findIndex(f=>f.name==='Дата рождения')]='1995-02-02';
    const groups=archivedPeople([r,duplicate,other]);
    window.__originalRecords=db.records;db.records=[r,duplicate];
    return {people:groups.length,counts:groups.map(p=>p.records.length).sort(),records:groups.reduce((n,p)=>n+p.records.length,0)};
  });
  assert.equal(peopleResult.people,2);assert.deepEqual(peopleResult.counts,[1,2]);assert.equal(peopleResult.records,3);
  await page.locator('[data-action=choose-person]').click();assert.equal(await page.locator('#people [data-action=person]').count(),1);
  await page.locator('#person-search').fill('001-26-1234ABCD');assert.equal(await page.locator('#people [data-action=person]').count(),1);
  await page.locator('#people [data-action=person]').click();
  assert.equal((await page.locator('#issue [name=applicant]').inputValue()).trim().toLowerCase().replace(/\s+/g,' '),'тестовый заявитель');
  await page.evaluate(()=>{db.records=window.__originalRecords;delete window.__originalRecords;});
  await page.locator('#issue [name=applicant]').fill('');
  await page.locator('#issue [type=submit]').click();
  assert.ok(await page.locator('[aria-invalid=true]').count()>0);
  assert.equal(await page.evaluate(()=>document.activeElement.name),'applicant');
  // Fill all visible required fields, including passport constraints.
  await page.locator('#issue [name=applicant]').fill('Тестовый Новый Заявитель');
  await page.locator('#issue [name=date]').fill(today);
  await page.evaluate(()=>{
    for (const el of document.querySelectorAll('#issue .grid input:enabled,#issue .grid select:enabled')) {
      if(el.name==='date'||el.name==='applicant')continue;
      if(el.tagName==='SELECT') el.value=el.options[1]?.value||'';
      else if(el.type==='date') el.value='2000-01-01';
      else if(el.pattern) el.value=el.pattern.includes('{4}')?'1234':'123456';
      else if(el.type==='number') el.value='12';
      else if(el.type==='time')el.value='12:00';
      else el.value='Тестовое значение';
      el.dispatchEvent(new Event('input',{bubbles:true}));
    }
  });
  await page.locator('[data-action=inspect]').click();
  assert.ok(await page.locator('dialog .paper').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('dialog').isVisible(),false);
  await page.locator('#issue [type=submit]').click();
  await page.locator('#preview').waitFor();
  await page.locator('.loading').waitFor({state:'detached'});
  assert.ok((await page.locator('#preview .serial').innerText()).includes(firstNumber));
  await page.locator('#print-mode').selectOption('half');
  await page.screenshot({path:path.join(artifacts,'preview-half.png'),fullPage:true});
  await page.evaluate(()=>{window.__nativePrint=window.print.bind(window);window.print=()=>window.dispatchEvent(new Event('afterprint'));});
  await page.locator('[data-action=print]').click();
  await page.locator('dialog[open]').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(state.records[0].printedAt,undefined,'cancel must not mark printed');
  await page.locator('[data-action=print]').click();
  await page.locator('dialog [data-action=confirm]').click();
  await page.locator('.loading').waitFor({state:'detached'});
  assert.ok(state.records[0].printedAt);
  await page.locator('[data-action=repeat]').click();
  await page.waitForFunction(()=>document.querySelector('#number-preview')?.dataset.number);
  assert.notEqual(await page.locator('#number-preview').innerText(),firstNumber);
  assert.equal(await page.locator('#issue [name=applicant]').inputValue(),'Тестовый Новый Заявитель');
  await page.locator('nav [data-id=archive]').click();
  await page.locator('#archive').waitFor();
  await page.keyboard.press('/');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'search');
  await page.locator('#search').fill(firstNumber);
  assert.equal(await page.locator('.record').count(),1);
  await page.locator('[data-action=filters]').click();
  await page.locator('#status').selectOption('Распечатана');
  assert.equal(await page.locator('.record').count(),1);
  await page.locator('#status').selectOption('Оформлена');
  assert.equal(await page.locator('.record').count(),0);
  await page.locator('[data-action=reset]').first().click();
  await page.screenshot({path:path.join(artifacts,'portal.png'),fullPage:true});
  const downloadWait = page.waitForEvent('download');
  await page.locator('[data-action=csv]').click();
  const csvDownload = await downloadWait;
  const csv = fs.readFileSync(await csvDownload.path(),'utf8');
  assert.ok(csv.includes('Распечатана')&&csv.includes('Тестовый Новый Заявитель'));
  assert.equal(await page.locator('.transfer [data-action=backup]').count(),0);
  await page.locator('[data-action=exit]').click();
  await page.locator('#login').waitFor();
  assert.equal(await page.evaluate(()=>!db&&!session&&!me),true);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem(sessionKey)),null);
  await page.reload();await page.locator('#login').waitFor();
  await signIn(page,'admin');
  assert.ok((await page.locator('.metrics').innerText()).includes('За 7 дней'));
  await page.screenshot({path:path.join(artifacts,'statistics.png'),fullPage:true});
  await page.locator('nav [data-id=archive]').click();
  await page.locator('#archive').waitFor();
  await page.locator('[data-action=cancel]').first().click();
  await page.locator('#revoke [name=reason]').fill('Тестовая причина аннулирования');
  await page.locator('#revoke [type=submit]').click();
  await page.waitForFunction(()=>db.records[0].status==='Аннулирована');
  await page.locator('.loading').waitFor({state:'detached'});
  assert.equal(state.records[0].status,'Аннулирована');
  await page.locator('[data-action=view]').first().click();
  await page.locator('#preview').waitFor();
  await page.locator('.loading').waitFor({state:'detached'});
  assert.ok((await page.locator('#preview .paper').innerText()).includes('Тестовая причина'));
  await page.locator('#preview [data-action=return]').click();
  await page.locator('[data-action=cancel]').first().click();
  await page.locator('dialog [data-action=confirm]').click();
  await page.waitForFunction(()=>document.querySelector('.record .badge')?.textContent==='Распечатана');
  // Export / merge full snapshot and verify it is not restricted by archive filters.
  await page.locator('[data-action=backup]').click();
  const backupWait=page.waitForEvent('download');
  await page.locator('[data-action=backup-download]').click();
  const backupFile=await backupWait;
  const backup=JSON.parse(fs.readFileSync(await backupFile.path(),'utf8'));
  assert.equal(backup.templates.length,catalog.length);assert.equal(backup.records.length,state.records.length);
  await page.locator('#file').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(backup))});
  await page.locator('[data-action=restore-database]').click();
  await page.locator('.loading').waitFor({state:'detached'});
  assert.equal(restorePayload.records.length,state.records.length);
  // Existing local source and its preferences must remain byte-for-byte unchanged.
  const legacy={users:[{...users[0],id:'operator',salt:'old',hash:'old'}],records:[record()],templates:catalog,offices:[office,office,office]};
  await page.evaluate((legacy)=>{localStorage.setItem('mfc-spravki:v1',JSON.stringify(legacy));localStorage.setItem('mfc-spravki:v1:operator:favorites','["1"]');},legacy);
  await page.evaluate(()=>archive());
  const legacyDownload=page.waitForEvent('download');
  await page.locator('[data-action=legacy]').click();
  await legacyDownload;
  await page.locator('[data-action=restore-database]').waitFor();
  assert.equal(await page.evaluate(()=>localStorage.getItem('mfc-spravki:v1')),JSON.stringify(legacy));
  await page.locator('[data-action=restore-database]').click();
  await page.locator('.loading').waitFor({state:'detached'});
  assert.equal(restorePayload.personal[0].item,'favorites');
  assert.equal(restorePayload.users[0].hash,undefined);
  await page.locator('nav [data-id=users]').click();
  await page.locator('#main [data-action=user]').first().click();
  await page.locator('#user [name=name]').fill('Новый Тестовый Сотрудник');
  await page.locator('#user [name=job]').fill('Специалист');
  await page.locator('#user [name=desk]').fill('07');
  await page.locator('#user [name=login]').fill('test_new');
  await page.locator('#user [name=password]').fill('TestPassword123!');
  await page.locator('#user [type=submit]').click();
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.ok(users.some(u=>u.login==='test_new'));
  const member=users.find(u=>u.login==='test_new');
  await page.locator(`[data-action=user][data-id="${member.id}"]`).click();
  await page.locator('#user [name=desk]').fill('08');
  await page.locator('#user [name=role]').selectOption('admin');
  await page.locator('#user [name=password]').fill('ResetPassword123!');
  await page.locator('#user [type=submit]').click();
  await page.locator('dialog').waitFor({state:'hidden'});
  assert.equal(member.role,'admin');assert.equal(member.desk,'08');
  for(const blocked of [true,false]) {
    await page.locator(`[data-action=block][data-id="${member.id}"]`).click();
    await page.locator('dialog [data-action=confirm]').click();
    await page.waitForFunction(({id,blocked})=>db.users.find(u=>u.id===id)?.blocked===blocked,{id:member.id,blocked});
    assert.equal(member.blocked,blocked);
  }
  await page.locator('nav [data-id=templates]').click();
  await page.locator('[data-action=template]').first().click();
  await page.locator('#template [name=title]').fill('Тестовый шаблон');
  await page.locator('#template [name=num]').fill('МФЦ-900');
  await page.locator('#template [name=code]').fill('ТЕСТ-900');
  await page.locator('#template [type=submit]').click();
  await page.locator('#results').waitFor();
  assert.ok(state.templates.some(t=>t.num==='МФЦ-900'));
  // Generate every original form in every print layout. Never rely on screen geometry.
  const contrast=[];
  for(const screen of ['archive','stats','users','templates','offices']) {
    await page.evaluate(screen=>navigate(screen),screen);
    await page.waitForTimeout(260);
    const failures=await page.locator('#app button,#app button *').evaluateAll(nodes=>{
      const rgb=color=>(color.match(/[\d.]+/g)||[]).map(Number);
      const luminance=color=>rgb(color).slice(0,3).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4;}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
      return nodes.filter(el=>el.closest('button:not(:disabled)')&&el.getClientRects().length&&[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim())).map(el=>{
        let parent=el,bg;while(parent){bg=getComputedStyle(parent).backgroundColor;if((rgb(bg)[3]??1)>0)break;parent=parent.parentElement;}
        const fg=getComputedStyle(el).color,a=luminance(fg),b=luminance(bg||'rgb(255,255,255)');
        return {text:el.textContent.trim().slice(0,60),ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),fg,bg};
      }).filter(x=>x.ratio<4.5);
    });
    contrast.push({screen,failures});
  }
  fs.writeFileSync(path.join(artifacts,'button-contrast.json'),JSON.stringify(contrast,null,2));
  assert.deepEqual(contrast.flatMap(s=>s.failures.map(f=>({...f,screen:s.screen}))),[],'button text contrast must be at least 4.5:1');
  const pdfjs=await import(pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')).href);
  let pdfChecks=0;
  const pdfStats=[];
  for (const mode of ['a4','half','a5']) {
    for(let i=0;i<catalog.length;i++) {
      const r=record(catalog[i],`TEST-${i+1}`);
      await page.evaluate(async({r,mode})=>{navigate('archive');printMode=mode;await preview(r);}, {r,mode});
      await page.emulateMedia({media:'print'});
      const buffer=await page.pdf({preferCSSPageSize:true,printBackground:true,displayHeaderFooter:false});
      const pdf=await pdfjs.getDocument({data:new Uint8Array(buffer),useSystemFonts:true}).promise;
      const texts=[];
      for(let n=1;n<=pdf.numPages;n++) {
        const pdfPage=await pdf.getPage(n);const viewport=pdfPage.getViewport({scale:1});
        const expected=mode==='a5'?[419.53,595.28]:[595.28,841.89];
        assert.ok(Math.abs(viewport.width-expected[0])<2&&Math.abs(viewport.height-expected[1])<2,`wrong paper ${mode} ${i}`);
        const content=await pdfPage.getTextContent();texts.push(content.items.map(x=>x.str).join(' '));
        for(const item of content.items)if(item.str.trim()){
          assert.ok(item.transform[5]>=0&&item.transform[5]<=viewport.height+1,`vertical overflow ${mode} ${i}`);
          if(mode==='half')assert.ok(item.transform[5]>=viewport.height/2,`not in top half A4: form ${i+1}`);
        }
      }
      const text=texts.join(' ');
      if(!text.includes('Тестовый Заявитель')) { fs.writeFileSync(path.join(artifacts,'failed-print.pdf'),buffer); console.log('PDF text:',text.slice(0,2000)); }
      assert.ok(text.replaceAll(' ','').includes('TEST-')&&text.includes('Тестовый Заявитель'),`missing body ${mode} ${i}: ${text.slice(0,600)}`);
      assert.ok(text.includes('Тестовый Сотрудник'),`missing document end ${mode} ${i}`);
      assert.ok(!text.includes('Формат печати')&&!text.includes('Обмен данными')&&!text.includes('Подготавливаем бланк'),`UI leaked into PDF ${mode} ${i}`);
      if(i===0||i===64)fs.writeFileSync(path.join(artifacts,`form-${i+1}-${mode}.pdf`),buffer);
      pdfStats.push({form:i+1,mode,pages:pdf.numPages});pdfChecks++;
      await pdf.destroy();
    }
  }
  assert.ok(pdfStats.filter(x=>x.mode==='half'&&x.pages===1).length>=55,'ordinary compact forms should fit on half A4');
  // A deliberately long form must flow to more pages without losing the last line.
  const longRecord=record();longRecord.template.body=Array.from({length:85},(_,i)=>`Строка ${i+1}: {Заявитель}. Проверка длинного документа без обрезки.`).join('\n')+'\nКОНЕЦДОКУМЕНТА';
  await page.evaluate(async(r)=>{navigate('archive');printMode='half';await preview(r);},longRecord);
  const longBuffer=await page.pdf({preferCSSPageSize:true});
  const longPdf=await pdfjs.getDocument({data:new Uint8Array(longBuffer),useSystemFonts:true}).promise;
  assert.ok(longPdf.numPages>1);
  const longText=[];
  for(let n=1;n<=longPdf.numPages;n++){const content=await(await longPdf.getPage(n)).getTextContent();longText.push(content.items.map(i=>i.str).join(' '));}
  assert.ok(longText.join(' ').includes('КОНЕЦДОКУМЕНТА'));
  assert.equal((longText.join(' ').match(/Строка/g)||[]).length,85);
  assert.ok(longText.at(-1).includes('Тестовый Сотрудник'));
  fs.writeFileSync(path.join(artifacts,'long-half.pdf'),longBuffer);await longPdf.destroy();
  await page.emulateMedia({media:'screen',reducedMotion:'reduce'});
  await page.evaluate(()=>navigate('archive'));
  assert.equal(await page.locator('#main').evaluate(el=>getComputedStyle(el).animationName),'none');
  assert.deepEqual(await page.locator('#app button').evaluateAll(nodes=>nodes.filter(el=>{
    const s=getComputedStyle(el);return s.backgroundColor==='rgba(0, 0, 0, 0)'||s.backgroundImage!=='none'||s.boxShadow!=='none';
  }).map(el=>el.dataset.action)),[],'all buttons must have a matte opaque background');
  await page.setViewportSize({width:390,height:844});
  for (const selector of ['header nav','#sections','#archive .transfer']) {
    const layout = await page.locator(selector).evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,overflow:getComputedStyle(el).overflowX}));
    assert.ok(layout.scroll<=layout.width+1,`hidden navigation buttons: ${selector}`);
    assert.notEqual(layout.overflow,'auto',`horizontal navigation strip: ${selector}`);
  }
  await page.screenshot({path:path.join(artifacts,'mobile-portal.png'),fullPage:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'mobile horizontal overflow');
  await page.evaluate(()=>navigate('stats'));
  await page.screenshot({path:path.join(artifacts,'mobile-statistics.png'),fullPage:true});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.evaluate(()=>{lastActive=Date.now()-16*60*1000;persistSession();});
  await page.reload();await page.locator('#login').waitFor();assert.equal(await page.evaluate(()=>savedSession()),null,'idle timeout must survive reload');
  await signIn(page,'admin');deniedRead=true;await page.reload();await page.locator('#login').waitFor();assert.equal(await page.evaluate(()=>savedSession()),null,'blocked access must discard saved session');deniedRead=false;
  await require('./reception_scenarios.cjs')({page,context,state,users,signIn,assert,artifacts});
  assert.deepEqual(errors,[]);
  const report={passed:true,pdfChecks,forms:catalog.length,pdfStats,browserErrors:errors,checks:['operator issuance, reserved number and duplication','required validation, preview and Escape','print cancellation and explicit printed status','portal filters and search shortcut','JSON and CSV download','revoke reason and restore','full database import/export','legacy localStorage preservation','template and staff creation','PDF layouts for every template and long text pagination','mobile and reduced motion']};
  fs.writeFileSync(path.join(artifacts,'test-report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({passed:true,pdfChecks,forms:catalog.length,browserErrors:errors}));
  if(process.env.MFC_NATIVE_PRINT) {
    await page.setViewportSize({width:1360,height:950});
    await page.emulateMedia({media:'screen',reducedMotion:'no-preference'});
    await page.evaluate(async(r)=>{navigate('archive');printMode='half';await preview(r);document.title='МФЦ · Проверка печати половины A4';window.print=window.__nativePrint;setTimeout(()=>window.print(),300);},record(catalog[64],'TEST-PRINT-A4'));
    console.log('NATIVE_PRINT_READY');
    const finished=path.join(artifacts,'native-review-complete');
    for(let i=0;i<180&&!fs.existsSync(finished);i++)await new Promise(resolve=>setTimeout(resolve,1000));
  }
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{await browser?.close();staticServer.close();});
