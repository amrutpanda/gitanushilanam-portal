// Local synthetic fixtures only. Never run against production.
const {chromium}=require(process.env.EXAM_PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('fs'),assert=require('assert');
(async()=>{
 const manifest=JSON.parse(fs.readFileSync('review_accounts/test-registrations.json','utf8'));
 const token=manifest.local_admin_token,root='http://127.0.0.1:8787/admin/api/competitions';
 async function api(path,body){
  const response=await fetch(root+path,{method:body?'POST':'GET',headers:{Origin:'http://127.0.0.1:5500',Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json();assert(response.ok&&data.success,data.message);return data;
 }
 const original=(await api('/summary?round=main-quiz-r1')).exam;
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 let changed=false;
 try{
  // Explicit IST controls must not drift with the organizer's computer timezone.
  const context=await browser.newContext({timezoneId:'America/New_York'}),page=await context.newPage();
  await page.addInitScript(t=>sessionStorage.setItem('gitanushilanam_local_competition_admin',t),token);
  if(process.env.EXAM_ADMIN_SCRIPT)await page.route('**/js/admin-competitions.js*',route=>route.fulfill({path:process.env.EXAM_ADMIN_SCRIPT,contentType:'application/javascript'}));
  await page.goto('http://127.0.0.1:5500/admin-competitions.html');await page.waitForSelector('#cmWorkspace:not([hidden])');
  await page.selectOption('#cmRound','main-quiz-r1');await page.click('[data-view="exam"]');
  const opens=page.getByLabel('Start date and time (IST)'),closes=page.getByLabel('End date and time (IST)');
  await opens.fill('2026-12-18T13:15:00');await closes.fill('2026-12-21T00:00:00');
  await page.getByRole('button',{name:'Preview change',exact:true}).click();await page.locator('#cmConfirm[open]').waitFor();
  assert.equal((await api('/summary?round=main-quiz-r1')).exam.opens_at,original.opens_at,'Preview must not change the window');
  await page.fill('#cmReason','Local IST window control verification');await page.check('#cmAgree');changed=true;await page.click('#cmApply');
  await page.locator('#cmConfirm').waitFor({state:'hidden'});
  const saved=(await api('/summary?round=main-quiz-r1')).exam;
  assert.equal(saved.opens_at,Date.parse('2026-12-18T13:15:00+05:30'));
  assert.equal(saved.closes_at,Date.parse('2026-12-21T00:00:00+05:30'));
  await page.reload();await page.waitForSelector('#cmWorkspace:not([hidden])');await page.click('[data-view="exam"]');
  assert.equal(await opens.inputValue(),'2026-12-18T13:15');assert.equal(await closes.inputValue(),'2026-12-21T00:00');
  console.log('PASS: dashboard edits start/end in IST, preview is read-only, and saved dates survive reload in another browser timezone.');
 }finally{
  if(changed){
   const input={action:'exam-settings',round:'main-quiz-r1',data:{opens_at:original.opens_at,closes_at:original.closes_at,duration_minutes:original.duration_ms/60000,question_seconds:original.step_ms/1000,enabled:!!original.enabled}};
   const preview=await api('/preview',input);
   await api('/apply',{...input,revision:preview.revision,preview_hash:preview.preview_hash,request_id:crypto.randomUUID(),reason:'Restore local window after browser verification',confirm:true});
  }
  await browser.close();
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
