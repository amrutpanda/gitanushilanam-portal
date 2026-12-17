// Runs only with loopback servers and the generated synthetic test registrations.
const {chromium}=require(process.env.EXAM_PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('fs'),assert=require('assert');
(async()=>{
 const manifest=JSON.parse(fs.readFileSync('review_accounts/test-registrations.json','utf8')),account=manifest.accounts[0];
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:5500/index.html');await page.locator('.participant-quick-links a[href="main-quiz.html"]').click();
 assert(page.url().endsWith('/main-quiz.html'));const ids=[];
 for(let i=0;i<2;i++){
  await page.fill('#submissionEmail',account.email);await page.fill('#submissionPhone',account.phone.slice(3));await page.selectOption('#submissionPhoneCountryCode','+91');
  await page.locator('#submissionLoginForm button').click();await page.waitForFunction(()=>document.querySelector('#practiceStart')&&!document.querySelector('#practiceStart').disabled);
  assert((await page.locator('#practiceInfo').innerText()).includes('Submissions remaining: '+(10-i)));
  const started=page.waitForResponse(r=>r.url().endsWith('/main-quiz-r1/start'));await page.click('#practiceStart');const data=await(await started).json();assert.equal(data.questions.length,20);ids.push(data.attempt.id);
  await page.locator('#practiceQuestion').waitFor();await page.click('#practiceSubmit');await page.click('#practiceFinish');await page.getByRole('heading',{name:'Submission received',exact:true}).waitFor();
  assert.equal(await page.locator('.practice-result button').count(),1);assert.equal(await page.locator('#examReceipt').count(),0);assert((await page.locator('#examResultMessage').innerText()).includes('published later'));
  await page.click('#practiceClose');await page.click('#submissionLogout');
 }
 assert.notEqual(ids[0],ids[1]);assert.deepEqual(errors,[]);
 // Leave this deliberately synthetic account ready for organizer review again.
 const response=await page.evaluate(async(token)=>{
   const input={action:'allowance',round:'main-quiz-r1',participant:'registration:900001',data:{remaining_submissions:10,reopen_incomplete:false}};
   const send=async(path,data)=>{const r=await fetch('http://127.0.0.1:8787/admin/api/competitions/'+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});return r.json();};
   const preview=await send('preview',input);return send('apply',{...input,preview_hash:preview.preview_hash,revision:preview.revision,request_id:crypto.randomUUID(),reason:'Restore synthetic account allowance after browser verification',confirm:true});
 },manifest.local_admin_token);assert(response.success);
 await browser.close();console.log('Browser passed: homepage Main Quiz link, normal +91 email/phone login, repeat fresh papers, exact allowance deduction, unchanged completion without receipt; synthetic allowance restored to ten.');
})().catch(e=>{console.error(e);process.exit(1);});
