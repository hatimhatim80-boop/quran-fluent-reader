// Mobile-sized regression against the files extracted from the Android build.
// Inputs simulate speech-recognition results. They are not microphone recordings.
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const base = 'http://127.0.0.1:4173';
const server = spawn('node', ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4173', '--strictPort', '--outDir', process.env.QFR_PREVIEW || 'dist'], {stdio:'inherit'});
const errors = [];
let browser, page;
mkdirSync('checks', { recursive: true });
const snap = async name => page.screenshot({path:'checks/' + name + '.png', timeout:5000});
const btn = name => page.getByRole('button', {name, exact:true}).first();
const test = name => page.getByTestId(name).first();
const transcript = text => page.evaluate(value => window.testSpeech.onresult({results:[[{transcript:value}]]}), text);
const opening = JSON.parse(readFileSync('src/data/reviewBoundaries.json', 'utf8')).openings[10];
const title = opening + ' — الجزء 6';
const assertCard = async (p, index) => {
  await test('review-live').waitFor();
  assert.equal(await test('review-live').getAttribute('data-page'), String(p));
  assert.equal(await test('review-live').getAttribute('data-verse-index'), String(index));
  assert.equal(await test('review-session-title').innerText(), title);
};
try {
  for (let i=0; i<60; i++) {
    try { if ((await fetch(base)).ok) break; } catch {}
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  browser = await chromium.launch({executablePath:process.env.CHROME_BIN || '/usr/bin/google-chrome', headless:true, args:['--no-sandbox']});
  const context = await browser.newContext({viewport:{width:360,height:738}, locale:'ar', isMobile:true, hasTouch:true, serviceWorkers:'block'});
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => { errors.push(e.message); console.error('PAGE ERROR', e.message); });
  page.on('dialog', d => d.accept());
  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start(){ window.testSpeech = this; this.onstart?.(); }
      stop(){ this.onend?.(); }
      abort(){ this.onend?.(); }
    };
  });
  await page.goto(base + '/sessions');
  await btn('جلسة جديدة').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('مراجعة الحفظ', {exact:true}).click();
  const select = dialog.getByLabel('اختر نطاق المراجعة');
  assert.equal(await btn('إنشاء الجلسة').isDisabled(), true);
  await btn('سورة').click();
  await select.selectOption('2');
  await dialog.locator('p').filter({hasText:'سورة البقرة'}).first().waitFor();
  await btn('حزب').click();
  await select.selectOption('11');
  await dialog.locator('p').filter({hasText:opening + ' — الحزب 11'}).first().waitFor();
  await btn('جزء').click();
  await select.selectOption('6');
  await dialog.locator('p').filter({hasText:title}).first().waitFor();
  await btn('إنشاء الجلسة').scrollIntoViewIfNeeded();
  await snap('01-choice');
  await btn('إنشاء الجلسة').click();
  await page.getByTestId('session-title-preview-name').filter({hasText:title}).waitFor();
  console.log('PASS scope and automatic titles for surah 2, hizb 11, juz 6');
  await test('tahfeez-session-review-settings').getByText('إخفاء آيات', {exact:true}).click();
  await test('start-review').click();
  await assertCard(102, 0);
  await test('recite-answer').waitFor();
  await snap('02-card');
  console.log('PASS Juz 6 starts on page 102, verse index 0');
  await test('recite-answer').click();
  await btn('إيقاف التسميع').waitFor();
  await transcript('كلام غير صحيح');
  await page.waitForTimeout(150);
  assert.equal(await test('review-live').getAttribute('data-revealed'), 'false');
  await transcript('لا يحب الله');
  await page.getByTestId('recognized-count').filter({hasText:'3/'}).waitFor();
  await snap('03-partial');
  await transcript('لا يحب الله الجهر بالسوء من القول إلا من ظلم وكان الله سميعا عليما');
  await page.locator('[data-revealed="true"]').waitFor();
  console.log('PASS rejected unrelated text, advanced 3 words and accepted complete 4:148');
  await page.waitForTimeout(700);
  await page.goto(base + '/sessions');
  await page.getByText(title, {exact:true}).first().waitFor();
  await snap('04-saved');
  await btn('استئناف').click();
  await assertCard(102, 0);
  console.log('PASS saved title and first card after reload and resume');
  await page.goto(base + '/sessions');
  await btn('تغيير نطاق المراجعة').click();
  await test('session-title-preview-name').waitFor();
  await page.getByRole('button', {name:/الجزء 6/}).first().click();
  await page.getByRole('tab', {name:'الأجزاء'}).click();
  await page.getByText('الجزء 10', {exact:true}).first().click();
  await page.getByTestId('session-title-preview-name').filter({hasText:'الجزء 10'}).waitFor();
  await test('start-review').click();
  await test('review-live').waitFor();
  assert.equal(await test('review-live').getAttribute('data-page'),'182');
  console.log('PASS edit via juz label, Juz 10 opens at 182');
  assert.deepEqual(errors, []);
} catch (error) {
  if (page) {
    await snap('failure').catch(()=>{});
    console.error('Screen:', (await page.locator('body').innerText().catch(()=> '')).slice(-2000));
  }
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
