import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
const app = spawn('npm', ['run','preview','--','--host','127.0.0.1','--port','4173','--strictPort'], {stdio:'inherit'});
const base='http://127.0.0.1:4173';
let browser;
try {
  for(let i=0;i<60;i++) { try { if((await fetch(base)).ok) break; } catch{} await new Promise(r=>setTimeout(r,500)); }
  browser = await chromium.launch({headless:true, args:['--no-sandbox']});
  const context=await browser.newContext({viewport:{width:412,height:915},serviceWorkers:'block'});
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',e=>{ errors.push(e.message); console.error('PAGE ERROR',e.message); });
  await page.goto(base,{waitUntil:'domcontentloaded'});
  await page.getByRole('heading',{name:'بوابة التحفيظ',exact:true}).waitFor({timeout:30000});
  await page.getByRole('heading',{name:'حفظ وفهم القرآن',exact:true}).waitFor();
  assert.equal(await page.locator('#qfr-boot').count(),0);
  assert.equal(await page.locator('[data-qfr-render-error]').count(),0);
  console.log('PASS: bundled app opened the home page');
  await page.getByRole('heading',{name:'بوابة التحفيظ',exact:true}).click();
  await page.getByRole('heading',{name:'بوابة التحفيظ',exact:true}).waitFor({timeout:60000});
  const review = page.getByText('مراجعة',{exact:true}).first();
  if (await review.isVisible({timeout:12000}).catch(()=>false)) {
    await review.click();
    await page.getByText(/إنشاء جلسة مراجعة|إعدادات جلسة المراجعة/).first().waitFor({timeout:30000});
    console.log('PASS: memorization review setup opened');
  } else {
    console.log('PASS: memorization portal opened');
  }
  await page.waitForTimeout(1000);
  assert.equal(await page.locator('[data-qfr-render-error]').count(),0);
  assert.equal(await page.getByText('حدث خطأ غير متوقع',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
  await page.evaluate(()=>localStorage.setItem('quran-app-setup-done','1'));
  await page.goto(base+'/mushaf',{waitUntil:'domcontentloaded'});
  const timedSwitch = page.getByRole('button',{name:/التلاوة مع إظهار الغريب/});
  await timedSwitch.waitFor({timeout:60000});
  await timedSwitch.click();
  await page.getByLabel('القارئ المتزامن').waitFor({timeout:20000});
  assert.equal(await page.getByLabel('القارئ المتزامن').locator('option').count(),3);
  await page.getByLabel('القارئ المتزامن').selectOption('timed-afasy');
  await page.getByLabel('سرعة التلاوة').selectOption('0.75');
  assert.equal(await timedSwitch.getAttribute('aria-pressed'),'true');
  await timedSwitch.click();
  assert.equal(await page.getByLabel('القارئ المتزامن').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: synchronized ghareeb recitation controls open and preserve reader startup');
  // Exercise a missing JS bundle, as can happen during an interrupted update.
  const recovery = await context.newPage();
  await recovery.route('**/assets/*.js', route=>route.abort());
  await recovery.goto(base,{waitUntil:'domcontentloaded'});
  await recovery.evaluate(async()=>{
    localStorage.setItem('review-sessions-preserve-check','saved');
    sessionStorage.setItem('session-preserve-check','saved');
    await new Promise((resolve,reject)=>{
      const r=indexedDB.open('qfr-smoke-user-data',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('records');
      r.onsuccess=()=>{
        const db=r.result; const t=db.transaction('records','readwrite');
        t.objectStore('records').put('saved','progress'); t.oncomplete=()=>{db.close();resolve()};t.onerror=reject;
      };r.onerror=reject;
    });
  });
  await recovery.getByRole('button',{name:'إصلاح الواجهة وإعادة الفتح'}).waitFor({timeout:20000});
  await recovery.unroute('**/assets/*.js');
  await recovery.getByRole('button',{name:'إصلاح الواجهة وإعادة الفتح'}).click();
  await recovery.getByRole('heading',{name:'بوابة التحفيظ',exact:true}).waitFor({timeout:30000});
  const retained=await recovery.evaluate(async()=>{
    const idb=await new Promise((resolve,reject)=>{
      const r=indexedDB.open('qfr-smoke-user-data',1);
      r.onsuccess=()=>{const db=r.result;const v=db.transaction('records').objectStore('records').get('progress');v.onsuccess=()=>{db.close();resolve(v.result)};v.onerror=reject};r.onerror=reject;
    });
    return [localStorage.getItem('review-sessions-preserve-check'),sessionStorage.getItem('session-preserve-check'),idb];
  });
  assert.deepEqual(retained,['saved','saved','saved']);
  console.log('PASS: failed bundle recovery preserves localStorage, sessionStorage and IndexedDB');
} finally { await browser?.close(); app.kill('SIGTERM'); }
