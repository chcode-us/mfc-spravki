/* Isolated browser MFA regression checks. Auth is mocked; no real user is enrolled. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { createHash } = require('node:crypto');
let googleEnabled = false;
let googleChallenge;
let googleRedirect;
let linked = false;
let denyStaff = false;
const root = path.resolve(__dirname, '..');
const artifacts = path.resolve(process.env.MFC_ARTIFACTS || path.join(root, 'test-results'));
fs.mkdirSync(artifacts, {recursive:true});
const user = {id:'10000000-0000-4000-8000-000000000000',login:'operator',name:'Тестовый Сотрудник',job:'Специалист',role:'operator',desk:'04',blocked:false};
const secret = 'JBSWY3DPEHPK3PXP'; // Public, artificial test fixture.
const factors = [];
const refreshLevels = new Map();
let reads = 0, deletes = 0, changedPasswordWith;
const errors = [];
function token(aal) {return `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({aal})).toString('base64url')}.fixture`;}
function auth(aal) {
  const refresh_token = crypto.randomUUID(); refreshLevels.set(refresh_token,aal);
  return {access_token:token(aal),refresh_token,expires_in:3600};
}
const level = (req) => {try{return JSON.parse(Buffer.from(req.headers().authorization.split('.')[1],'base64url')).aal;}catch{return 'aal1';}};
const server = http.createServer((req,res)=>{
  const file=path.resolve(root,decodeURIComponent(new URL(req.url,'http://localhost').pathname).replace(/^\/mfc-spravki\//,'')||'index.html');
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(file,(err,body)=>{res.writeHead(err?404:200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'})[path.extname(file)]||'application/octet-stream'});res.end(err?'':body);});
});
async function mock(route) {
  const req=route.request(), url=new URL(req.url()), data=req.postDataJSON()||{};
  const send=(json,status=200)=>route.fulfill({status,json,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}});
  if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*'}});
  await new Promise(resolve=>setTimeout(resolve,25));
  if(url.pathname.endsWith('/authorize')) {
    assert.equal(url.searchParams.get('provider'),'google');
    assert.equal(url.searchParams.get('prompt'),'select_account');
    assert.equal(url.searchParams.get('code_challenge_method'),'s256');
    googleChallenge=url.searchParams.get('code_challenge');
    googleRedirect=url.searchParams.get('redirect_to');
    if(url.pathname.includes('identities')) {
      assert.equal(level(req),'aal2');
      linked=true;
      return send({url:'https://accounts.google.com/test-choice'});
    }
    return route.fulfill({status:302,headers:{location:googleRedirect+'?code=test-code'}});
  }
  if(url.searchParams.get('grant_type')==='pkce') {
    assert.equal(data.auth_code,'test-code');
    assert.equal(createHash('sha256').update(data.code_verifier).digest('base64url'),googleChallenge);
    return send({...auth('aal1'),user:{id:user.id,identities:[{provider:'google'}]},provider_token:'fixture-provider-token'});
  }
  if(url.pathname.endsWith('/token')) return send(auth(url.search.includes('refresh_token')?(factors.some(f=>f.status==='verified')?refreshLevels.get(data.refresh_token):'aal1'):'aal1'));
  if(url.pathname.endsWith('/logout'))return send({});
  if(url.pathname.endsWith('/settings'))return send({external:{google:googleEnabled}});
  if(url.pathname.endsWith('/mfc_trust_device')) {
    assert.equal(level(req),'aal2');assert.match(data.device_hash,/^[0-9a-f]{64}$/);return send(null);
  }
  if(url.pathname.endsWith('/mfc_forget_devices'))return send(null);
  if(url.pathname.endsWith('/mfc-device-login')) return data.code==='123456'?send(auth('aal2')):send({error:'device_denied'},403);
  if(url.pathname.endsWith('/user')) {
    if(req.method()==='PUT'){changedPasswordWith=level(req);if(factors.some(f=>f.status==='verified')&&level(req)!=='aal2')return send({error_code:'insufficient_aal'},422);return send(user);}
    return send({...user,factors,identities:linked?[{provider:'google'}]:[]});
  }
  if(url.pathname.endsWith('/factors')) {
    const id=crypto.randomUUID();factors.push({id,factor_type:'totp',status:'unverified',friendly_name:data.friendly_name});
    return send({id,type:'totp',totp:{secret,uri:`otpauth://totp/MFC:operator?secret=${secret}&issuer=MFC`}});
  }
  if(url.pathname.endsWith('/challenge'))return send({id:crypto.randomUUID(),expires_at:Math.floor(Date.now()/1000)+300});
  if(url.pathname.endsWith('/verify')) {
    if(data.code==='000000')return send({error_code:'mfa_verification_failed',msg:'Wrong code'},422);
    const factor=factors.find(f=>f.id===url.pathname.split('/').at(-2));
    assert.ok(factor,'verified factor must exist');factor.status='verified';return send(auth('aal2'));
  }
  if(req.method()==='DELETE'&&url.pathname.includes('/factors/')) {
    const i=factors.findIndex(f=>f.id===url.pathname.split('/').pop());
    if(factors[i]?.status==='verified'&&level(req)!=='aal2')return send({error_code:'insufficient_aal'},422);
    factors.splice(i,1);deletes++;return send({});
  }
  if(url.pathname.endsWith('/mfc_read')) {
    reads++;
    if(denyStaff)return send({message:'MFC_DENIED'},403);
    if(factors.some(f=>f.status==='verified')&&level(req)!=='aal2')return send({message:'MFC_MFA_REQUIRED'},400);
    return send({archiveOnly:false,me:user.id,role:user.role,users:[user],templates:[],offices:[],records:[],personal:{},rev:1,configRev:1});
  }
  if(url.pathname.endsWith('/mfc_service_mode')) return send(false);
  throw Error('Unexpected mocked request '+url.pathname);
}
let browser;
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}/mfc-spravki/`;
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const context=await browser.newContext({locale:'ru-RU',viewport:{width:1440,height:1000}});
  await context.route('https://lffetyshtimphkpichjc.supabase.co/**',mock);
  context.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));
  const page=await context.newPage();
  async function password(p) {
    await p.goto(base);await p.locator('#preloader').waitFor({state:'detached'});
    await p.locator('[name=login]').fill('operator');await p.locator('#pass').fill('MockPassword123!');await p.locator('#login [type=submit]').click();await p.locator('.loading').waitFor({state:'detached'});
  }
  async function settings(p) {await p.locator('[data-action=profile]').click();await p.locator('[data-action=mfa-settings]').click();await p.locator('[data-action=mfa-enroll]').waitFor();}
  async function code(p,form,value='123456') {await p.locator(`#${form} [name=code]`).fill(value);await p.locator(`#${form} [type=submit]`).click();}
  await password(page);await page.locator('header').waitFor();
  // Closing an unconfirmed enrollment must never enable MFA or retain a key in the DOM.
  await settings(page);await page.locator('[data-action=mfa-enroll]').click();await page.locator('#mfa-enrollment').waitFor();
  assert.equal(factors.length,1);await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('.mfa-secret')?.textContent);
  for(let n=0;n<40&&factors.length;n++)await new Promise(r=>setTimeout(r,25));
  assert.equal(factors.length,0);assert.equal(deletes,1);
  await settings(page);await page.locator('[data-action=mfa-enroll]').click();await page.locator('#mfa-enrollment').waitFor();
  await code(page,'mfa-enrollment','000000');await page.locator('dialog .warn.error').waitFor();
  assert.equal(factors[0].status,'unverified');assert.ok(await page.locator('.mfa-qr svg').isVisible());
  await code(page,'mfa-enrollment');await page.locator('[data-action=mfa-disable]').waitFor();
  assert.equal(factors[0].status,'verified');assert.equal(await page.evaluate(()=>assurance()),'aal2');
  assert.equal(await page.locator('.mfa-secret').count(),0);
  const storage=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));
  assert.ok(!storage.includes(secret),'secret must not be persisted');assert.ok(!storage.includes('MockPassword'),'password must not be persisted');
  await page.keyboard.press('Escape');await page.reload();await page.locator('header').waitFor();
  assert.equal(await page.locator('#mfa-login').count(),0,'elevated session must restore after reload');
  // A new login may not fetch protected data before verification.
  const second=await context.newPage();const readsBefore=reads;await password(second);await second.locator('#mfa-login').waitFor();
  assert.equal(reads,readsBefore);assert.equal(await second.evaluate(()=>db),null);assert.equal(await second.locator('header').count(),0);
  await code(second,'mfa-login','000000');await second.waitForFunction(()=>document.querySelector('#notice')?.textContent.includes('Код не подошёл'));
  assert.equal(await second.locator('header').count(),0);assert.equal(reads,readsBefore);
  await second.screenshot({path:path.join(artifacts,'mfa-login.png'),fullPage:true});
  await code(second,'mfa-login');await second.locator('header').waitFor();
  // Restore an AAL1 tab with an enabled factor: challenge first, preserve its intended screen.
  await second.evaluate(({access,refresh})=>{session.access_token=access;session.refresh_token=refresh;page='archive';persistSession();},{access:token('aal1'),refresh:auth('aal1').refresh_token});
  await second.reload();await second.locator('#mfa-login').waitFor();assert.equal(await second.evaluate(()=>savedSession()),null);
  await code(second,'mfa-login');await second.locator('#archive').waitFor();
  // Password proof must be checked, but the password update must use the active AAL2 session.
  await second.locator('[data-action=profile]').click();
  await second.locator('[name=currentPassword]').fill('MockPassword123!');await second.locator('[name=password]').fill('NextPassword123!');await second.locator('[name=repeatPassword]').fill('NextPassword123!');
  await second.locator('#passwordChange [type=submit]').click();await second.locator('#login').waitFor();assert.equal(changedPasswordWith,'aal2');
  await password(second);await code(second,'mfa-login');await second.locator('header').waitFor();
  await settings(second);await second.screenshot({path:path.join(artifacts,'mfa-settings.png'),fullPage:true});
  await second.locator('[data-action=mfa-disable]').click();await code(second,'mfa-disable','000000');await second.locator('dialog .warn.error').waitFor();
  assert.equal(factors.length,1,'bad code must never disable factor');await code(second,'mfa-disable','654321');await second.locator('[data-action=mfa-enroll]').waitFor();
  assert.equal(factors.length,0);assert.equal(await second.evaluate(()=>assurance()),'aal1');
  await second.keyboard.press('Escape');await second.evaluate(()=>{endSession();login();});await password(second);await second.locator('header').waitFor();
  assert.equal(await second.locator('#mfa-login').count(),0,'ordinary password login remains available after opt-out');
  // MFA enabled in another tab/device must lock an already open AAL1 workspace as well.
  factors.push({id:crypto.randomUUID(),factor_type:'totp',status:'verified',friendly_name:'Другое устройство'});
  await second.evaluate(()=>syncData().catch(()=>{}));await second.locator('#mfa-login').waitFor();
  assert.equal(await second.evaluate(()=>me),null);assert.equal(await second.evaluate(()=>db),null);
  await code(second,'mfa-login');await second.locator('header').waitFor();
  assert.deepEqual(errors,[]);
  await second.locator('[data-action=profile]').click();
  await second.locator('[data-action=trust-device]').click();
  await second.locator('#trust-browser [type=submit]').click();
  await second.waitForFunction(()=>!!trustedBrowser());
  await second.keyboard.press('Escape');
  await second.locator('[data-action=exit]').click();
  await second.locator('#device-login').waitFor();
  await second.locator('[data-action=choose-login][data-id=password]').click();
  await second.locator('#pass').waitFor();await second.screenshot({path:path.join(artifacts,'signin-desktop.png')});
  await second.setViewportSize({width:360,height:800});
  await second.locator('[data-action=choose-login][data-id=code]').click();
  await second.screenshot({path:path.join(artifacts,'signin-code-mobile.png')});
  assert.ok(await second.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await code(second,'device-login','000000');await second.locator('#notice.error').waitFor();
  assert.equal(await second.evaluate(()=>me),null);
  await code(second,'device-login');await second.locator('header').waitFor();
  await second.locator('[data-action=profile]').click();await second.locator('[data-action=forget-devices]').click();
  await second.locator('[data-action=confirm]').click();await second.waitForFunction(()=>!trustedBrowser());
  await second.emulateMedia({reducedMotion:'reduce'});
  await context.route('https://accounts.google.com/**',r=>r.fulfill({status:302,headers:{location:googleRedirect+'?code=test-code'}}));
  googleEnabled=true;
  await second.keyboard.press('Escape');
  await second.locator('[data-action=profile]').click();
  await second.locator('[data-action=google-link]').click();
  await second.locator('#mfa-login').waitFor();
  assert.equal(googleRedirect,base);
  assert.equal(second.url(),base);
  await code(second,'mfa-login');await second.locator('header').waitFor();
  await second.locator('[data-action=profile]').click();
  await second.getByText('Аккаунт Google привязан.').waitFor();
  await second.keyboard.press('Escape');
  await second.locator('[data-action=exit]').click();
  const beforeGoogle=reads;
  await second.locator('[data-action=google-login]').click();
  await second.locator('#mfa-login').waitFor();
  assert.equal(reads,beforeGoogle);
  await code(second,'mfa-login');await second.locator('header').waitFor();
  assert.equal(await second.evaluate(()=>JSON.stringify(sessionStorage).includes('fixture-provider-token')),false);
  await second.locator('[data-action=exit]').click();
  factors.length=0;
  denyStaff=true;
  await second.locator('[data-action=google-login]').click();
  await second.locator('#login').waitFor();
  await second.locator('#notice.error').waitFor();
  assert.equal(await second.evaluate(()=>!!me||!!db||!!savedSession()),false);
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(artifacts,'mfa-report.json'),JSON.stringify({passed:true,realUsersEnrolled:0,browserErrors:errors,checks:['optional enrollment and cancellation','invalid enrollment code','no secret or password in storage','AAL2 session restoration','challenge before protected data','invalid login code','AAL1 restored tab challenge','password change with AAL2','disable requires fresh valid code','ordinary login after opt-out','MFA enabled elsewhere locks AAL1 workspace']},null,2));
  console.log('Optional MFA browser flows: passed; no production users enrolled');
})().catch(err=>{console.error(err);process.exitCode=1;}).finally(async()=>{await browser?.close();server.close();});
