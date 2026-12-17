// Focused local preview check. Requires Playwright and an installed Chrome, not production access.
const {chromium}=require(process.env.EXAM_PLAYWRIGHT_MODULE || 'playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const base='http://127.0.0.1:5500';
const screenshots=path.resolve('.wrangler/exam-preview-screenshots');
fs.mkdirSync(screenshots,{recursive:true});
(async()=>{
    const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',headless:true,args:['--no-sandbox']});
    const errors=[];
    async function login(page,email,phone='9876543210') {
        await page.locator('#submissionEmail').fill(email);
        await page.locator('#submissionPhone').fill(phone);
        await page.locator('#submissionLoginForm button').click();
        try { await page.locator('#practiceStart').waitFor(); }
        catch(error) {
            console.error({login:await page.locator('#submissionLoginStatus').textContent(),page:await page.locator('#submissionPageStatus').textContent(),errors});
            await page.screenshot({path:path.join(screenshots,'login-error.png')});
            throw error;
        }
        await page.waitForFunction(()=>!document.querySelector('#practiceStart').disabled);
    }
    async function begin(page) {
        const response=page.waitForResponse(r=>r.url().endsWith('/main-quiz-r1/start'));
        await page.locator('#practiceStart').click();
        const data=await (await response).json();
        await page.locator('#practiceQuestion').waitFor();
        return data;
    }
    async function track(page) {page.on('pageerror',error=>errors.push(error.message));await page.goto(base+'/main-quiz.html',{waitUntil:'domcontentloaded'});}
    const context=await browser.newContext({viewport:{width:1365,height:900}}), page=await context.newPage();
    await track(page);await login(page,'junior@example.test');
    const first=await begin(page);
    assert.equal(first.questions.length,20);
    if(first.questions[0].tiles) {
        await page.locator('.tile-option').first().click();await page.locator('.tile-slot').first().click();
    } else await page.locator('#practiceOptions input').first().check();
    await page.screenshot({path:path.join(screenshots,'desktop-question.png')});
    await page.locator('#practiceNext').click();
    const q2=await page.locator('#practiceQuestion').textContent();
    await page.reload({waitUntil:'domcontentloaded'});await login(page,'junior@example.test');
    const resumed=await begin(page);
    assert.equal(resumed.attempt.id,first.attempt.id);assert.equal(resumed.attempt.deadline,first.attempt.deadline);
    assert.equal(await page.locator('#practiceTitle').textContent(),'Question 2 of 20');
    assert.equal(await page.locator('#practiceQuestion').textContent(),q2);
    assert.equal(await page.locator('#practiceCount').textContent(),'1 / 20 answered');
    const second=await context.newPage();await track(second);await login(second,'junior@example.test');
    await second.locator('#practiceStart').click();
    await second.waitForFunction(()=>document.querySelector('#practiceInfo').textContent.includes('another tab'));
    await second.close();
    const matchIndex=first.questions.findIndex((q,i)=>i>=1 && q.kind==='match');
    assert.ok(matchIndex>=1);
    for(let n=1;n<matchIndex;n++) await page.locator('#practiceNext').click();
    assert.equal(await page.locator('.tile-slot').count(),4);
    await page.locator('.tile-option').first().click();await page.locator('.tile-slot').first().click();
    assert.equal(await page.locator('.tile-remove').count(),1);
    await page.screenshot({path:path.join(screenshots,'desktop-matching.png')});
    for(let n=matchIndex;n<19;n++) await page.locator('#practiceNext').click();
    let receipt, lost=false;
    await page.route('**/api/exams/main-quiz-r1/submit',async route=>{
        if(lost) return route.continue();
        lost=true;
        const response=await route.fetch();const data=await response.json();
        assert.equal(data.attempt.status,'submitted');receipt=data.attempt.receipt;
        await route.abort('failed');
    });
    await page.locator('#practiceSubmit').click();await page.locator('#practiceFinish').click();
    await page.getByRole('button',{name:'Retry submit',exact:true}).waitFor();
    const retryResponse=page.waitForResponse(r=>r.url().endsWith('/main-quiz-r1/submit') && r.ok());
    await page.getByRole('button',{name:'Retry submit',exact:true}).click();
    assert.equal((await (await retryResponse).json()).attempt.receipt,receipt);
    await page.getByRole('heading',{name:'Submission received',exact:true}).waitFor();
    assert.equal(await page.locator('#examReceipt').count(),0);
    assert.equal((await page.locator('.practice-result').textContent()).includes(receipt),false);
    assert.match(await page.locator('#examResultMessage').textContent(),/published later/);
    await page.screenshot({path:path.join(screenshots,'receipt.png')});

    const mobile=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}), school=await mobile.newPage();
    await track(school);await login(school,'school@example.test','1000000000000001');
    await school.locator('#practiceMedium').selectOption('hi');
    const schoolPaper=await begin(school);assert.equal(schoolPaper.attempt.category,'senior');assert.equal(schoolPaper.attempt.language,'hi');
    const schoolMatchIndex=schoolPaper.questions.findIndex(q=>q.kind==='match');
    assert.ok(schoolMatchIndex>=0);
    for(let n=0;n<schoolMatchIndex;n++) await school.locator('#practiceNext').click();
    await school.locator('.tile-option').first().tap();await school.locator('.tile-slot').first().tap();
    assert.equal(await school.locator('.tile-remove').count(),1);
    assert.equal(await school.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await school.screenshot({path:path.join(screenshots,'mobile-hindi-matching.png')});

    // Exercise the same timer code with the browser clock, intercepting saves/submits
    // so simulated time cannot mutate the real local attempt's server clock.
    const timed=await context.newPage();await track(timed);await timed.clock.install();
    await login(timed,'adult@example.test');const timedPaper=await begin(timed);
    const saves=[],submits=[];
    await timed.route('**/api/exams/main-quiz-r1/save',async route=>{
        const data=route.request().postDataJSON();saves.push(data);
        await route.fulfill({json:{success:true,attempt:{...timedPaper.attempt,revision:data.revision,saved_at:timedPaper.server_time+saves.length*300000}}});
    });
    await timed.route('**/api/exams/main-quiz-r1/submit',async route=>{
        submits.push(route.request().postDataJSON());
        await route.fulfill({json:{success:true,attempt:{...timedPaper.attempt,status:'submitted',receipt:'timer-test-receipt',result:'pending_publication'}}});
    });
    await timed.clock.fastForward(61000);
    assert.equal(await timed.locator('#practiceTitle').textContent(),'Question 2 of 20');
    await timed.clock.fastForward(240000);
    await timed.waitForFunction(()=>document.querySelector('#practiceNotice').textContent.includes('Progress saved'));
    assert.equal(saves.length,1);assert.equal(saves[0].position,5);
    await timed.clock.fastForward(300000);
    await timed.waitForFunction(()=>document.querySelector('#practiceTitle').textContent==='Question 11 of 20');
    await timed.waitForFunction(at=>document.querySelector('#practiceNotice').textContent.includes(new Date(at).toLocaleTimeString()),timedPaper.server_time+600000);
    assert.equal(submits.length,0);
    await timed.clock.fastForward(300000);
    await timed.waitForFunction(()=>document.querySelector('#practiceTitle').textContent==='Question 16 of 20');
    await timed.waitForFunction(at=>document.querySelector('#practiceNotice').textContent.includes(new Date(at).toLocaleTimeString()),timedPaper.server_time+900000);
    await timed.clock.fastForward(300000);
    await timed.getByRole('heading',{name:'Submission received',exact:true}).waitFor();assert.equal(submits.length,1);assert.equal(saves.length,3);
    assert.equal(errors.length,0,errors.join('\n'));
    console.log('PASS: desktop/mobile, school Hindi login, interactive tiles, refresh, competing tabs, lost-receipt retry, question timeout, five-minute save and total-time submission.');
    await browser.close();
})().catch(error=>{console.error(error);process.exit(1);});
