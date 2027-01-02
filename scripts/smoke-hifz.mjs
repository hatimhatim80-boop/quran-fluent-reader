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
const hiddenControls = async () => {
  await page.locator('[data-testid="review-live"][data-listening="true"][data-controls-hidden="true"]').waitFor();
  await test('listening-hint').waitFor();
  assert.equal(await test('review-live').locator('button:visible').count(),0);
};
const showControls = async () => {
  await page.locator('[data-review-scroll-container]').tap({position:{x:140,y:124}});
  await btn('إيقاف التسميع').waitFor();
  assert.equal(await test('review-live').getAttribute('data-listening'),'true');
  await page.locator('button[title="إعدادات الجلسة"]').first().waitFor();
  await page.locator('button[title="تصفير وقت الجلسة"]').first().waitFor();
};
const segment = text => page.evaluate(value => {
  const match=[{transcript:value}];
  match.isFinal=true;
  window.testSpeech.onresult({resultIndex:0, results:[match]});
}, text);
const opening = JSON.parse(readFileSync('src/data/reviewBoundaries.json', 'utf8')).openings[10];
const title = opening + ' — الجزء 6';
const waitWords = async (shown, blanks) => {
  await page.waitForFunction(([count, remaining]) => {
    const card = document.querySelector('[data-testid="review-live"]');
    const words = card?.querySelectorAll('[data-revealed-word="true"]');
    return card?.dataset.revealed === 'false' && words?.length === count &&
      card.querySelectorAll('[data-blanked="true"]').length === remaining;
  }, [shown, blanks]);
};
// Check the words the user can actually read, not only the numeric counter.
const plain = s => s.replace(/[۞ـ\p{M}]/gu, '').replace(/ٱ/g, 'ا');
const verifyLayout = async (count, expected) => {
  await page.evaluate(async () => { await document.fonts.ready; });
  const result = await test('review-live').locator('[data-review-token]').evaluateAll(nodes => nodes.map(box => {
    const text = box.querySelector('[data-review-text]');
    const style = getComputedStyle(text);
    const rect = text.getBoundingClientRect();
    const frame = box.closest('[data-review-scroll-container]').getBoundingClientRect();
    const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return {
      text: text.textContent, hidden: style.visibility === 'hidden',
      blank: box.dataset.blanked === 'true',
      visible: text.checkVisibility({checkOpacity:true, checkVisibilityCSS:true}) && style.color !== 'rgba(0, 0, 0, 0)',
      inFront: box.contains(center),
      inside: rect.left >= frame.left - 1 && rect.right <= frame.right + 1,
      x: rect.x, y: rect.y, right: rect.right, width: rect.width, height: rect.height,
    };
  }));
  assert.equal(result.length,expected.length);
  assert.deepEqual(result.map(r => plain(r.text)),expected);
  for (const [i, token] of result.entries()) {
    assert.equal(token.hidden, i >= count);
    assert.equal(token.blank, i >= count);
    assert.equal(token.visible, i < count);
    assert.ok(token.width > 0 && token.height > 0 && token.inside, JSON.stringify(token));
    if (i < Math.min(count, 4)) assert.ok(token.inFront, 'covered word ' + token.text);
    for (const other of result.slice(0,i)) {
      if (Math.abs(other.y-token.y) < 3) {
        assert.ok(token.right <= other.x + 0.5 || token.x >= other.right - 0.5, 'overlap: ' + token.text + ' / ' + other.text);
      }
    }
  }
  console.log('VISIBLE',count,result.filter(t=>t.visible).map(t=>t.text).join(' '));
  return result.map(t=>[Math.round(t.x),Math.round(t.width)]);
};
// A nonempty span may still contain no painted letters when the
// platform is missing Quran glyphs. Verify ink inside every revealed word.
const verifyInk = async (name, count) => {
  const shot = readFileSync('checks/' + name + '.png').toString('base64');
  const result = await page.evaluate(async png => {
    const view = document.querySelector('[data-testid="review-live"]');
    const words = [...view.querySelectorAll('[data-revealed-word="true"] [data-review-text]')];
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image, 0, 0);
    const scale = canvas.width / window.innerWidth;
    return words.map(text => {
      const box = text.getBoundingClientRect();
      const pixel = ctx.getImageData(Math.floor(box.left*scale), Math.floor(box.top*scale),
        Math.max(1,Math.floor(box.width*scale)), Math.max(1,Math.floor(box.height*scale))).data;
      let ink=0;
      for(let j=0; j<pixel.length; j+=4) {
        if (pixel[j]<150 && pixel[j+1]>pixel[j]+22 && pixel[j+1]<199 && pixel[j+3]===255) ink++;
      }
      return {text:text.textContent,ink,width:Math.round(box.width),font:getComputedStyle(text).fontFamily};
    });
  },shot);
  assert.equal(result.length,count);
  console.log('PAINT',name,result.map(w=>w.text+'='+w.ink).join(' '));
  for (const word of result) {
    assert.ok(word.font.includes('UthmanicHafs22'),JSON.stringify(word));
    assert.ok(word.ink >= 4, 'No visible letters in ' + JSON.stringify(word));
  }
};
const revealControls = async () => {
  const view=test('review-live');
  await view.waitFor();
  if (await view.getAttribute('data-controls-hidden') === 'true') {
    await page.locator('[data-review-scroll-container]').tap({position:{x:140,y:108}});
  }
  await page.locator('button[title="إعدادات الجلسة"]').first().waitFor();
};
const assertFitted = async (label) => {
  await page.locator('[data-testid="review-live"][data-controls-hidden="true"]').waitFor();
  await page.locator('[data-fit-page="true"]').first().waitFor();
  await page.evaluate(async () => {await document.fonts.ready;});
  await page.waitForTimeout(470);
  assert.equal(await test('review-live').locator('button:visible').count(),0);
  assert.equal(await test('review-live').getByText(/^صفحة [0-9]+$/).count(),0);
  const measure = await page.locator('[data-review-scroll-container]').evaluate(area => {
    const paper = area.querySelector('.review-paper'), block=paper.querySelector('.quran-page');
    return [area.clientWidth,area.clientHeight,area.scrollWidth,area.scrollHeight,
      block.scrollWidth,block.clientWidth,parseFloat(getComputedStyle(block).fontSize)];
  });
  assert.ok(measure[2]<=measure[0]+1 && measure[3]<=measure[1]+1 &&
    measure[4]<=measure[5]+1 && measure[6]>=9, label+' overflow '+JSON.stringify(measure));
  console.log('PASS page fits',label,measure.join(','));
};
const openPreferences = async () => {
  await revealControls();
  await page.locator('button[title="إعدادات الجلسة"]').first().click();
  await test('review-settings-screen').waitFor();
  assert.ok(await test('review-settings-screen').evaluate(el=>el.offsetWidth===window.innerWidth&&el.offsetHeight>=window.innerHeight-1));
};
const closePreferences = async () => {
  await test('close-review-settings').click();
  await test('review-settings-screen').waitFor({state:'hidden'});
};
const verifyStableAudio=async()=>{
  await openPreferences();
  await test('settings-audio').click();
  await test('reciter-muaiqly').click();
  await btn('الآية السابقة').click();
  await page.waitForFunction(()=>window.lastPlayed===147);
  const started=await page.evaluate(()=>window.playCount);
  await test('settings-review').click();
  await btn('ترتيب المصحف').click();
  await page.waitForTimeout(500);
  const after=await page.evaluate(()=>window.playCount);
  console.log('PASS stable autoplay on queue refresh 4:147 - starts before/after unchanged queue:',started,after);
  assert.equal(after,started,'Do not start over when the same references resolve again');
  await test('settings-audio').click();
  await btn('بدون تشغيل تلقائي').click();
  await test('reciter-kfgqpc-hudhaify-hafs').click();
  await closePreferences();
};
const audioControls = async () => {
  // Synthetic media elements and separate local entries for 4:147 and 4:150.
  await page.evaluate(async () => {
    await new Promise((resolve,reject)=>{
      const req=indexedDB.open('quran-audio',2);
      req.onupgradeneeded=()=>{ for(const k of ['files','meta']) if(!req.result.objectStoreNames.contains(k)) req.result.createObjectStore(k); };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result;
        const tx=db.transaction('files','readwrite');
        for(const ayah of [147,150]) for(const key of ['kfgqpc:kfgqpc-hudhaify-hafs','islamicnetwork:muaiqly']) tx.objectStore('files').put(
          new Blob([new Uint8Array(4096+ayah)],{type:'audio/mpeg'}), key+':hafs:004'+ayah);
        tx.oncomplete=()=>{db.close();resolve();};
        tx.onerror=()=>reject(tx.error);
      };
    });
  });
  for (const [direction, number] of [['previous',147],['next',150]]) {
    await revealControls();
    await test('play-'+direction).click();
    await page.waitForFunction(n=>window.lastPlayed===n,number);
    await page.locator('[data-playing-audio="true"][data-controls-hidden="true"]').waitFor();
    assert.equal(await test('review-live').locator('button:visible').count(),0);
    await waitWords(0,28);
    await revealControls();
    await test('stop-review-audio').click();
    await page.locator('[data-playing-audio="false"]').waitFor();
  }
  console.log('PASS previous and following audio around both hidden verses, hide, touch and stop');
};

const assertCard = async (p, index) => {
  await test('review-live').waitFor();
  assert.equal(await test('review-live').getAttribute('data-page'), String(p));
  assert.equal(await test('review-live').getAttribute('data-verse-index'), String(index));
  await revealControls();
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
    window.Audio = class extends EventTarget {
      async play(){window.playCount=(window.playCount||0)+1; window.lastPlayed=(await (await fetch(this.src)).blob()).size-4096;}
      pause(){}
      removeAttribute(){this.src='';}
    };
    window.SpeechRecognition = class {
      start(){ window.testSpeech = this; this.onstart?.(); }
      stop(){ this.onend?.(); }
      abort(){ this.onend?.(); }
    };
  });
  // Confirm review works without downloaded fonts or CDN access.
  await page.route('https://**/*', route =>
    route.request().resourceType() === 'font' || route.request().url().includes('cdn.jsdelivr.net')
      ? route.abort() : route.continue());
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
  await test('hide-ayat-2').click();
  assert.equal(await test('hidden-ayah-count').innerText(), '2');
  await test('hide-ayat-2').evaluate(el => el.scrollIntoView({block:'center'}));
  await page.waitForTimeout(450);
  assert.equal(await test('hide-ayat-2').getAttribute('aria-pressed'),'true');
  assert.equal(await test('hide-ayat-1').getAttribute('aria-pressed'),'false');
  assert.equal(await test('tahfeez-session-review-settings').getByText('إخفاء آيات', {exact:true}).getAttribute('aria-pressed'),'true');
  await snap('02-setup');
  await test('start-review').click();
  await assertFitted('4:148');
  await snap('00-full-mushaf');
  await audioControls();
  await verifyStableAudio();
  await assertCard(102, 0);
  await waitWords(0, 28);
  assert.equal(await test('review-live').getAttribute('data-passage-size'), '2');
  await test('recite-answer').waitFor();
  const face = await page.evaluate(async () => {
    const loaded=await document.fonts.load('400 20px "UthmanicHafs22"','۞لَّا ٱللَّهُ ٱلۡجَهۡرَ');
    return loaded.some(font=>font.status==='loaded');
  });
  assert.equal(face,true);
  await snap('02-card');
  console.log('PASS Juz 6 starts on page 102, verse index 0');
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  const first = 'لا يحب الله الجهر بالسوء من القول إلا من ظلم وكان الله سميعا عليما';
  const second = 'إن تبدوا خيرا أو تخفوه أو تعفوا عن سوء فإن الله كان عفوا قديرا';
  const correct = first + ' ' + second;
  const expected = correct.split(' ');
  await page.waitForTimeout(400);
  const empty = await verifyLayout(0,expected);
  await transcript('كلام غير صحيح');
  await page.waitForTimeout(140);
  await waitWords(0, 28);
  await transcript('لا');
  await waitWords(1, 27);
  await transcript('لا يحب');
  await waitWords(2, 26);
  await hiddenControls();
  await showControls();
  await waitWords(2,26);
  await snap('03-touch-controls');
  await hiddenControls();
  await waitWords(2,26);
  console.log('PASS tap brings all controls back, idle hides them again without revealing or stopping');
  await transcript('لا يحب الله');
  await waitWords(3, 25);
  await transcript('لا يحب الله القول بالسوء');
  await page.waitForTimeout(850);
  await waitWords(3, 25);
  assert.equal(await btn('مدد مراجعة أطول').count(), 0);
  console.log('PASS three words appeared in their real blanks, wrong fourth word blocked progression and rating');
  await transcript('لا يحب الله الجهر');
  await waitWords(4, 24);
  await page.waitForTimeout(2300);
  assert.deepEqual(await verifyLayout(4,expected),empty);
  await snap('03-progress');
  await verifyInk('03-progress',4);
  await transcript(first);
  await waitWords(14, 14);
  await page.waitForTimeout(450);
  assert.deepEqual(await verifyLayout(14,expected),empty);
  await snap('04-first-ayah');
  await verifyInk('04-first-ayah',14);
  await transcript(first + ' إن تبدوا خيرا');
  await waitWords(17, 11);
  await page.waitForTimeout(450);
  assert.deepEqual(await verifyLayout(17,expected),empty);
  await snap('05-second-ayah');
  await verifyInk('05-second-ayah',17);
  console.log('PASS Arabic glyphs painted in every revealed slot, CDN blocked');
  console.log('PASS Arabic text, foreground visibility, stable positions and non-overlap in the packed review screen');
  await showControls();
  await test('recite-answer').click();
  await btn('متابعة التسميع').waitFor();
  await waitWords(17, 11);
  await btn('متابعة التسميع').click();
  await hiddenControls();
  await transcript(second.split(' ').slice(3).join(' '));
  await page.locator('[data-revealed="true"]').waitFor();
  assert.equal(await page.locator('[data-revealed-ayah="true"]').count(), 28);
  console.log('PASS two ayahs stayed hidden until matched in order, and a microphone pause preserved the cursor');
  await page.waitForTimeout(700);
  await page.goto(base + '/sessions');
  await page.getByText(title, {exact:true}).first().waitFor();
  await snap('04-saved');
  await btn('استئناف').click();
  await assertCard(102, 0);
  await waitWords(0, 28);
  console.log('PASS title and two-verse setting survived reload, spoken answers reset');
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  for (let i=0; i<expected.length; i+=2) {
    await segment(expected.slice(i,i+2).join(' '));
    if (i<26) await waitWords(i+2,26-i);
    if (i===0 || i===12) {
      await page.evaluate(() => { window.oldSpeech=window.testSpeech; window.testSpeech.onend(); });
      await page.waitForFunction(()=>window.testSpeech!==window.oldSpeech);
      await hiddenControls();
      await waitWords(i+2,26-i);
    }
  }
  console.log('PASS fourteen two-word segments, including a recognizer restart after word 2 and across ayahs');
  await page.locator('[data-revealed="true"]').waitFor();
  await revealControls();
  await btn('مدد مراجعة أطول').click();
  await btn('يوم').click();
  await page.locator('[data-verse-index="2"][data-revealed="false"]').waitFor();
  assert.equal(await test('review-live').getAttribute('data-spoken-words'), '0');
  console.log('PASS group rating advances to 4:150 without overlapping 4:149');
  await page.waitForTimeout(650);
  await page.goto(base + '/sessions');
  await btn('استئناف').click();
  await assertCard(102, 2);
  await openPreferences();
  await snap('11-full-settings');
  await test('settings-colors').click();
  await test('highlight-previous-mint').click();
  await test('highlight-next-rose').click();
  await snap('12-colors');
  await test('settings-audio').click();
  await snap('13-audio');
  await test('settings-page').click();
  await snap('14-display');
  await test('font-smaller').click();
  assert.equal(await test('fit-toggle').getAttribute('aria-checked'),'false');
  await closePreferences();
  await page.locator('[data-fit-page="false"]').waitFor();
  const manualSize=await page.locator('.review-paper .quran-page').first().evaluate(el=>parseFloat(getComputedStyle(el).fontSize));
  assert.ok(manualSize<16,'Manual size '+manualSize);
  await openPreferences();
  await test('settings-page').click();
  await test('fit-toggle').click();
  await test('immersive-toggle').click();
  await closePreferences();
  await page.locator('[data-immersive="false"][data-controls-hidden="false"]').waitFor();
  await openPreferences();
  await test('settings-page').click();
  await test('immersive-toggle').click();
  await closePreferences();
  await assertFitted('review-4:150');
  const checkSides=async()=>{
    for (const [dir,color] of [['previous','23, 136, 102'],['next','206, 80, 129']]) {
      const first=page.locator('[data-review-neighbor="'+dir+'"]').first();
      await first.waitFor();
      const bg=await first.evaluate(e=>getComputedStyle(e).backgroundColor);
      assert.ok(bg.includes(color),dir+' unexpected shade '+bg);
    }
  };
  await checkSides();
  await snap('15-both-colors');
  await page.waitForTimeout(600);
  await page.goto(base+'/sessions');
  await btn('استئناف').click();
  await page.locator('[data-page="102"][data-verse-index="2"]').waitFor();
  await checkSides();
  await assertFitted('restored');
  console.log('PASS separate saved backgrounds, fullscreen settings and manual Hafs shrinking');
  await revealControls();
  const settings = page.locator('button[title="إعدادات الجلسة"]').first();
  await settings.click();
  const options = test('tahfeez-session-review-settings');
  await options.getByText('إخفاء كلمات', {exact:true}).click();
  await test('hide-words-3').click();
  await test('blank-position-start').click();
  await closePreferences();
  await waitWords(0, 3);
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  await transcript('إن');
  await waitWords(1, 2);
  await transcript('إن الذين');
  await waitWords(2, 1);
  await transcript('إن الذين يكفرون');
  await page.locator('[data-revealed="true"]').waitFor();
  assert.equal(await page.locator('[data-revealed-word="true"]').count(),3);
  console.log('PASS group rating survived reload and hidden-word mode revealed precisely three blanks');
  await revealControls();
  await settings.click();
  await options.getByText('إخفاء آيات', {exact:true}).click();
  await test('hide-ayat-10').click();
  await closePreferences();
  await page.locator('[data-passage-size="10"][data-revealed="false"]').waitFor();
  assert.equal(await page.locator('[data-review-page="102"]').count(),1);
  assert.equal(await page.locator('[data-review-page="103"]').count(),1);
  assert.equal(await page.locator('[data-revealed-word], [data-revealed-ayah]').count(),0);
  await revealControls();
  await btn('إظهار الإجابة').click();
  await page.locator('[data-revealed="true"]').waitFor();
  assert.equal(await page.locator('[data-blanked="true"]').count(),0);
  console.log('PASS ten ayahs across page break, live count change and manual reveal');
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
  await page.waitForTimeout(700);
  await page.goto(base + '/sessions');
  await btn('تغيير نطاق المراجعة').click();
  await test('session-title-preview-name').waitFor();
  await page.getByRole('button', {name:/الجزء 10/}).first().click();
  await page.getByRole('tab', {name:'الصفحات'}).click();
  await page.getByPlaceholder('بحث عن صفحة...').fill('153');
  await page.getByText('الصفحة 153', {exact:true}).first().click();
  await page.getByTestId('session-title-preview-name').filter({hasText:'153'}).waitFor();
  const confirmPage = page.getByRole('button', {name:/^تأكيد/}).first();
  if (await confirmPage.isVisible()) await confirmPage.click();
  await test('tahfeez-session-review-settings').getByText('إخفاء آيات', {exact:true}).click();
  await test('hide-ayat-1').click();
  await test('start-review').click();
  await page.locator('[data-page="153"][data-verse-index="0"]').waitFor();
  await assertFitted('7:23');
  await waitWords(0,12);
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  await transcript('قالا');
  await waitWords(1,11);
  const firstWord = page.locator('[data-revealed-word="true"] [data-review-text]').first();
  assert.equal(plain(await firstWord.textContent()),'قالا');
  assert.equal(await firstWord.evaluate(e=>getComputedStyle(e).visibility),'visible');
  await snap('06-qalaa');
  await showControls();
  await btn('إيقاف التسميع').click();
  await btn('من البداية').click();
  await waitWords(0,12);
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  await segment('قال');
  await waitWords(0,12);
  await segment('ربنا ظلمنا أنفسنا');
  await waitWords(4,8);
  const pending = page.locator('[data-unconfirmed="true"]');
  assert.equal(await pending.count(),1);
  assert.equal(plain(await pending.locator('[data-review-text]').textContent()),'قالا');
  await snap('07-aaraf-four');
  await segment('وإن لم تغفر لنا وترحمنا لنكونن من الخاسرين');
  await waitWords(12,0);
  await hiddenControls();
  assert.equal(await pending.count(),1);
  assert.equal(await test('recognized-count').innerText(),'11/12');
  await snap('08-aaraf-repeat');
  await showControls();
  await test('opening-check').waitFor();
  await snap('09-aaraf-controls');
  await segment('قالا');
  await page.locator('[data-revealed="true"]').waitFor();
  assert.equal(await pending.count(),0);
  assert.equal(await page.locator('[data-revealed-ayah="true"]').count(),12);
  await snap('10-aaraf-completed');
  console.log('PASS 7:23 page 153: exact first word, clipped opening, 11/12, voice correction alone, all 12 visible');

  await page.waitForTimeout(600);
  await page.goto(base + '/sessions');
  await btn('تغيير نطاق المراجعة').click();
  await test('session-title-preview-name').waitFor();
  await page.getByRole('button',{name:/ص\s*153/}).first().click();
  await page.getByRole('tab', {name:'الصفحات'}).click();
  await page.getByPlaceholder('بحث عن صفحة...').fill('260');
  await page.getByText('الصفحة 260', {exact:true}).first().click();
  await page.getByTestId('session-title-preview-name').filter({hasText:'260'}).waitFor();
  if (await confirmPage.isVisible()) await confirmPage.click();
  await test('start-review').click();
  await page.locator('[data-page="260"][data-verse-index="0"]').waitFor();
  await assertFitted('14:37');
  const hamza = page.locator('[data-hamza-carrier="true"]').filter({hasText:'أَفۡـِٔدَةٗ'}).first();
  await hamza.waitFor();
  assert.ok(await hamza.evaluate(el=>getComputedStyle(el).fontFamily.includes('UthmanicHafs22')));
  await snap('16-afidah');
  await hamza.screenshot({path:'checks/afidah-word.png'});
  for(const [width,height] of [[320,568],[412,892],[740,360]]) {
    await page.setViewportSize({width,height});
    await assertFitted(width+'x'+height);
    await snap('fit-'+width);
  }
  console.log('PASS page 260 has a visible hamza carrier at 14:37 and fits at all tested sizes');

  // 6:158, two pauses inside one long verse. Measure from delivery of the
  // simulated partial to actual visible ink; no microphone latency is inferred.
  await page.setViewportSize({width:360,height:738});
  await page.goto(base + '/sessions');
  await btn('تغيير نطاق المراجعة').click();
  await test('session-title-preview-name').waitFor();
  await page.getByRole('button',{name:/ص\s*260/}).first().click();
  await page.getByRole('tab', {name:'الصفحات'}).click();
  await page.getByPlaceholder('بحث عن صفحة...').fill('150');
  await page.getByText('الصفحة 150', {exact:true}).first().click();
  await page.getByTestId('session-title-preview-name').filter({hasText:'150'}).waitFor();
  if (await confirmPage.isVisible()) await confirmPage.click();
  await test('tahfeez-session-review-settings').getByText('إخفاء آيات', {exact:true}).click();
  await test('hide-ayat-1').click();
  await test('start-review').click();
  await page.locator('[data-page="150"][data-verse-index="0"]').waitFor();
  await assertFitted('6:158');
  await waitWords(0,37);
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  const afterStop = async (value,position,expected) => {
    const delay = await page.evaluate(async ({value,position})=>{
      const t=performance.now();
      window.testSpeech.onresult({results:[[{transcript:value}]]});
      while (performance.now()-t<1100) {
        await new Promise(resolve=>requestAnimationFrame(resolve));
        const el=document.querySelectorAll('[data-revealed-word="true"] [data-review-text]')[position-1];
        if(el && getComputedStyle(el).visibility==='visible') return [el.textContent,performance.now()-t];
      }
      return ['',-1];
    },{value,position});
    assert.equal(plain(delay[0]),expected);
    assert.ok(delay[1]>=0 && delay[1]<650,'waqf to first visible word '+delay.join(' '));
    console.log('PASS 6:158 first visible match after waqf',expected,Math.round(delay[1]),'ms from callback');
  };
  await segment('هل ينظرون إلا أن تأتيهم الملائكة أو يأتي ربك أو يأتي بعض آيات ربك');
  await waitWords(14,23);
  await page.evaluate(()=>{window.oldSpeech=window.testSpeech;window.testSpeech.onend();});
  await page.waitForFunction(()=>window.testSpeech!==window.oldSpeech);
  await segment('يو');
  await waitWords(14,23);
  await afterStop('م',15,'يوم');
  await transcript('يوم يأتي بعض آيات ربك لا ينفع نفسا إيمانها');
  await waitWords(23,14);
  await snap('17-anaam-158');
  await segment('يوم يأتي بعض آيات ربك لا ينفع نفسا إيمانها لم تكن آمنت من قبل أو كسبت في إيمانها خيرا');
  await waitWords(33,4);
  await afterStop('قل',34,'قل');
  await transcript('قل انتظروا إنا منتظرون');
  await page.locator('[data-revealed="true"]').waitFor();
  assert.equal(await page.locator('[data-revealed-ayah="true"]').count(),37);
  console.log('PASS 6:158 complete 37/37 preserving both stops and a split word');

  // 6:121 follows two other hidden ayat. Simulate a recognizer restart
  // and a connected sun letter, then a completely missing short opener.
  await page.waitForTimeout(600);
  await page.goto(base + '/sessions');
  await btn('تغيير نطاق المراجعة').click();
  await test('session-title-preview-name').waitFor();
  await page.getByRole('button',{name:/ص\s*150/}).first().click();
  await page.getByRole('tab', {name:'الصفحات'}).click();
  await page.getByPlaceholder('بحث عن صفحة...').fill('143');
  await page.getByText('الصفحة 143', {exact:true}).first().click();
  await page.getByTestId('session-title-preview-name').filter({hasText:'143'}).waitFor();
  if (await confirmPage.isVisible()) await confirmPage.click();
  await test('tahfeez-session-review-settings').getByText('إخفاء آيات', {exact:true}).click();
  await test('hide-ayat-3').click();
  await test('start-review').click();
  await page.locator('[data-page="143"][data-verse-index="0"]').waitFor();
  await assertFitted('6:119–121');
  await waitWords(0,62);
  const passage121=await test('review-live').locator('[data-review-token] [data-review-text]').allTextContents();
  assert.equal(passage121.length,62);
  await revealControls();
  await test('recite-answer').click();
  await hiddenControls();
  await segment(passage121.slice(0,42).join(' '));
  await waitWords(42,20);
  await segment('ولا تأكلوا مما لم يذكر اسم الله عليه وإنه لفسق');
  await waitWords(52,10);
  await page.evaluate(()=>{window.oldSpeech=window.testSpeech;window.testSpeech.onend();});
  await page.waitForFunction(()=>window.testSpeech!==window.oldSpeech);
  await transcript('وإن شياطين');
  await waitWords(54,8);
  const pair=page.locator('[data-revealed-word="true"] [data-review-text]');
  assert.deepEqual((await pair.allTextContents()).slice(-2),passage121.slice(52,54));
  assert.equal(await pair.nth(53).isVisible(),true);
  await snap('18-anaam-121');
  await segment('وإن شياطين ليوحون إلى أوليائهم ليجادلوكم');
  await waitWords(58,4);
  await segment('أطعتموهم إنكم لمشركون');
  await waitWords(61,1);
  const missed121=page.locator('[data-unconfirmed="true"][data-blanked="true"]');
  await missed121.waitFor({state:'attached'});
  assert.equal(await missed121.locator('[data-review-text]').isVisible(),false);
  assert.equal(await test('recognized-count').textContent(),'61/62');
  await snap('19-resume-121');
  await transcript('وإن أطعتموهم');
  await page.locator('[data-revealed="true"]').waitFor();
  assert.equal(await page.locator('[data-revealed-ayah="true"]').count(),62);
  console.log('PASS 6:121 wasl after restart, missed opener stays hidden, correction in context, 62/62');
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
