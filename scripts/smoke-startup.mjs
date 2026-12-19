import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assert.equal(await timedSwitch.getAttribute('aria-pressed'),'true');
  await page.getByLabel('القارئ المتزامن').waitFor({timeout:20000});
  assert.equal(await page.getByLabel('القارئ المتزامن').inputValue(),'timed-husary');
  assert.equal(await page.getByLabel('القارئ المتزامن').locator('option').count(),3);
  await page.getByLabel('القارئ المتزامن').selectOption('timed-afasy');
  await page.getByLabel('سرعة التلاوة').selectOption('0.75');
  const meaningPause=page.getByLabel('مدة التوقف عند المعنى');
  assert.equal(await meaningPause.inputValue(),'3');
  await meaningPause.selectOption('4');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('ghareeb-timed-preferences')).meaningPauseSeconds),4);
  await page.reload({waitUntil:'domcontentloaded'});
  await meaningPause.waitFor({timeout:60000});
  assert.equal(await meaningPause.inputValue(),'4');
  await meaningPause.selectOption('0');
  assert.equal(await timedSwitch.getAttribute('aria-pressed'),'true');
  await timedSwitch.click();
  assert.equal(await page.getByLabel('القارئ المتزامن').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: synchronized ghareeb recitation controls open and preserve reader startup');
  const dock=page.locator('[data-ghareeb-dock]');
  await dock.waitFor();
  for (const width of [320,360,412,768]) {
    await page.setViewportSize({width,height:800});
    const layout=await dock.evaluate(el=>{
      const outer=el.getBoundingClientRect();
      return {count:el.querySelectorAll('button').length,valid:[...el.querySelectorAll('button')].every(b=>{const r=b.getBoundingClientRect();return r.width>=44&&r.height>=44&&r.left>=outer.left-1&&r.right<=outer.right+1&&r.left>=-1&&r.right<=innerWidth+1;})};
    });
    assert.deepEqual(layout,{count:8,valid:true},'reader dock must fit '+width+'px');
  }
  await page.setViewportSize({width:412,height:915});
  await page.getByRole('button',{name:'أدوات القراءة',exact:true}).click();
  const tools=page.getByRole('dialog',{name:'أدوات القراءة'});
  await tools.waitFor();
  await tools.getByRole('button',{name:'الصفحة الأولى',exact:true}).waitFor();
  await tools.getByRole('button',{name:'الصفحة الأخيرة',exact:true}).waitFor();
  await tools.getByRole('button',{name:'وضع التركيز',exact:true}).click();
  await page.locator('[data-ghareeb-focus="true"]').waitFor();
  assert.equal(await dock.count(),0);
  assert.equal(await page.locator('[data-ghareeb-header]').count(),0);
  assert.equal(await page.getByRole('button',{name:'إظهار الأزرار',exact:true}).count(),0);
  await page.locator('[data-ghareeb-reader-surface]').click({position:{x:8,y:8}});
  await dock.waitFor();
  await dock.getByRole('button',{name:'فهرس المصحف',exact:true}).click();
  const index=page.getByRole('dialog',{name:'فهرس المصحف'});
  await index.getByLabel(/رقم الصفحة/).fill('0');
  await index.getByRole('button',{name:'انتقال',exact:true}).click();
  await index.getByRole('alert').waitFor();
  await index.getByLabel(/رقم الصفحة/).fill('4');
  await index.getByRole('button',{name:'انتقال',exact:true}).click();
  await index.waitFor({state:'hidden'});
  await dock.getByRole('button',{name:/مراجعة الغريب/}).click();
  await page.getByRole('button',{name:'إغلاق المراجعة',exact:true}).click();
  await dock.getByRole('button',{name:'التدريب على المعنى',exact:true}).click();
  await page.getByRole('heading',{name:'التدريب على المعنى',exact:true}).waitFor();
  await page.getByRole('button',{name:'إغلاق',exact:true}).last().click();
  assert.deepEqual(errors,[]);
  console.log('PASS: reader dock fits 320, 360, 412 and 768px; tools, focus, page jump, both review setup screens');
  // Seed two independent reading sessions in the actual persistence format,
  // then navigate and reload to exercise the bundled reader.
  await page.evaluate(async()=>{
    const now=Date.now();
    const mk=(id,name,type,start,end,current)=>({id,name,type,startPage:start,endPage:end,currentPage:current,createdAt:now,updatedAt:now,lastOpenedAt:now,archived:false,status:'active'});
    const state={state:{sessions:[mk('audit-a','اختبار نطاق أ','ghareeb-read',10,12,11),mk('audit-b','اختبار نطاق ب','ghareeb',25,26,25)],groups:[],activeSessionId:'audit-a'},version:0};
    const value=JSON.stringify(state);
    localStorage.setItem('sessions.v1',value);
    localStorage.setItem('quran-app-ghareeb-progress',JSON.stringify({currentPage:4,currentWordIndex:-1}));
    localStorage.removeItem('quran-app-progress-audit-a');
    localStorage.removeItem('quran-app-progress-audit-b');
    await new Promise((resolve,reject)=>{
      const r=indexedDB.open('sessions-persist',1);
      r.onupgradeneeded=()=>r.result.createObjectStore('keyval');
      r.onsuccess=()=>{const db=r.result,t=db.transaction('keyval','readwrite');t.objectStore('keyval').put(value,'sessions.v1');t.oncomplete=()=>{db.close();resolve()};t.onerror=reject;};r.onerror=reject;
    });
  });
  await page.goto(base+'/mushaf?sessionId=audit-a&resume=1',{waitUntil:'domcontentloaded'});
  await page.getByText('اختبار نطاق أ · ص 10–12',{exact:true}).waitFor({timeout:60000});
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('quran-app-progress-audit-a')||'{}').currentPage===11);
  await page.getByTitle('الصفحة التالية',{exact:true}).click();
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('quran-app-progress-audit-a')||'{}').currentPage===12);
  assert.equal(await page.getByTitle('الصفحة التالية',{exact:true}).isDisabled(),true);
  await page.goto(base+'/mushaf?sessionId=audit-b&resume=1',{waitUntil:'domcontentloaded'});
  await page.getByText('اختبار نطاق ب · ص 25–26',{exact:true}).waitFor({timeout:60000});
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('quran-app-progress-audit-b')||'{}').currentPage===25);
  await page.goto(base+'/mushaf',{waitUntil:'domcontentloaded'});
  await page.getByRole('button',{name:/التلاوة مع إظهار الغريب/}).waitFor({timeout:60000});
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('quran-app-ghareeb-progress')).currentPage),4);
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('quran-app-progress-audit-a')).currentPage),12);
  assert.deepEqual(errors,[]);
  console.log('PASS: independent reading sessions, exact start/resume, end bound and free browsing isolation');
  // Exercise the actual reader with a deterministic simulated media element.
  // Timing and Quran/meaning data are real; remote MP3 playback is not needed in CI.
  const timedContext=await browser.newContext({viewport:{width:412,height:915},serviceWorkers:'block'});
  const timedPage=await timedContext.newPage();
  timedPage.on('pageerror',e=>{errors.push(e.message);console.error('TIMED PAGE ERROR',e.message);});
  const timingData=JSON.parse(readFileSync('public/data/ghareeb-word-timings/Husary_64kbps.json','utf8'));
  const durations=Object.fromEntries(Object.entries(timingData).filter(([key])=>key.startsWith('2:')||key.startsWith('1:')).map(([key,rows])=>[key,Math.max(...rows.map(r=>r[3]))/1000+0.4]));
  await timedPage.addInitScript(({durations})=>{
    localStorage.setItem('quran-app-setup-done','1');
    localStorage.setItem('quran-app-ghareeb-progress',JSON.stringify({currentPage:2,currentWordIndex:-1}));
    if(!localStorage.getItem('ghareeb-timed-preferences'))localStorage.setItem('ghareeb-timed-preferences',JSON.stringify({enabled:true,reciterId:'timed-husary',rate:1,meaningPauseSeconds:3,smartPause:false,focusOnPlay:false,continuePages:false}));
    window.__timedPlayCount=0;window.__timedStarts=[];
    window.Audio=class MockAudio extends EventTarget{
      constructor(){super();this.paused=true;this.ended=false;this.currentTime=0;this.playbackRate=1;this._src='';this.duration=20;this.readyState=4;this.seeking=false;}
      set src(url){this.pause();clearTimeout(this._metadataTimer);this._src=url;this.ended=false;this.currentTime=0;this.readyState=0;const m=url.match(/(\d{3})(\d{3})\.mp3/);this.duration=m?durations[Number(m[1])+':'+Number(m[2])]||20:20;this._metadataTimer=setTimeout(()=>{this.readyState=4;this.dispatchEvent(new Event('loadedmetadata'));},10);}
      set currentTime(value){if(value>0&&this.readyState===0)throw Error('seek attempted before metadata');this._time=value;if(value<this.duration&&this.ended)this.ended=false;}
      get currentTime(){return this._time||0;}
      get src(){return this._src;}
      pause(){this.paused=true;this._pausedAt=performance.now();clearInterval(this._timer);}
      load(){}
      removeAttribute(name){if(name==='src')this.src='';}
      play(){
        clearInterval(this._timer);if(this.ended){this.currentTime=0;this.ended=false;}
        this.paused=false;window.__timedAudio=this;window.__timedPlayCount++;window.__timedStarts.push({src:this.src,time:this.currentTime,silence:performance.now()-(this._pausedAt??performance.now())});
        this._timer=setInterval(()=>{
          if(this.paused)return;
          this.currentTime=Math.min(this.duration,this.currentTime+0.08*this.playbackRate);
          if(this.currentTime>=this.duration){this.pause();this.ended=true;this.dispatchEvent(new Event('ended'));}
        },20);
        return Promise.resolve();
      }
    };
  },{durations});
  await timedPage.goto(base+'/mushaf',{waitUntil:'domcontentloaded'});
  await timedPage.getByLabel('مدة التوقف عند المعنى').waitFor({timeout:60000});
  const playButton=timedPage.getByRole('button',{name:'تشغيل التلاوة',exact:true});
  const holding=timedPage.locator('[data-ghareeb-timed-status="holding"]');
  await playButton.click({timeout:60000});
  await holding.waitFor({timeout:30000});
  const held=await timedPage.evaluate(()=>({clock:window.__timedAudio.currentTime,count:window.__timedPlayCount,paused:window.__timedAudio.paused}));
  assert.equal(held.paused,true);
  await timedPage.waitForTimeout(300);
  assert.equal(await timedPage.evaluate(()=>window.__timedAudio.currentTime),held.clock);
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n,held.count,{timeout:5000});
  console.log('PASS: meaning pause freezes the media clock and resumes automatically');
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n&&window.__timedAudio?.paused&&document.querySelector('[data-ghareeb-timed-status="holding"]'),held.count,{timeout:30000});
  // Replay from the real word boundary and from the beginning of its ayah.
  await timedPage.locator('[data-meaning-seen="true"]').first().waitFor({timeout:4000});
  const wordCheckpoint=await timedPage.evaluate(()=>JSON.parse(localStorage.getItem('ghareeb-timed-checkpoint-free')));
  const beforeRepeat=await timedPage.evaluate(()=>({n:window.__timedPlayCount,src:window.__timedAudio.src}));
  await timedPage.getByRole('button',{name:'إعادة الكلمة',exact:true}).click();
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n,beforeRepeat.n,{timeout:15000});
  const wordStart=await timedPage.evaluate(()=>window.__timedStarts.at(-1));
  assert.equal(wordStart.src,beforeRepeat.src);
  assert.ok(Math.abs(wordStart.time-wordCheckpoint.startMs/1000)<0.18,'word replay must use its verified starting offset');
  await holding.waitFor({timeout:30000});
  const beforeAyah=await timedPage.evaluate(()=>({n:window.__timedPlayCount,src:window.__timedAudio.src}));
  await timedPage.getByRole('button',{name:'إعادة الآية',exact:true}).click();
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n,beforeAyah.n,{timeout:15000});
  const ayahStart=await timedPage.evaluate(()=>window.__timedStarts.at(-1));
  assert.equal(ayahStart.src,beforeAyah.src);assert.equal(ayahStart.time,0);
  await holding.waitFor({timeout:30000});
  console.log('PASS: replay word at its exact offset and ayah from zero');
  const wordRepeatCount=timedPage.getByLabel('عدد مرات إعادة الكلمة'),ayahRepeatCount=timedPage.getByLabel('عدد مرات إعادة الآية');
  assert.equal(await wordRepeatCount.inputValue(),'1');assert.equal(await ayahRepeatCount.inputValue(),'1');
  await wordRepeatCount.selectOption('3');await ayahRepeatCount.selectOption('2');
  const multiWord=await timedPage.evaluate(()=>({n:window.__timedPlayCount,src:window.__timedAudio.src,ms:JSON.parse(localStorage.getItem('ghareeb-timed-checkpoint-free')).startMs}));
  await timedPage.getByRole('button',{name:'إعادة الكلمة',exact:true}).click();
  await timedPage.waitForFunction(n=>window.__timedPlayCount>=n+3,multiWord.n,{timeout:30000});
  await holding.waitFor({timeout:30000});
  const wordRenditions=await timedPage.evaluate(n=>window.__timedStarts.slice(n),multiWord.n);
  assert.equal(wordRenditions.length,3,'exactly three renditions before final hold');
  for(const r of wordRenditions){assert.equal(r.src,multiWord.src);assert.ok(Math.abs(r.time-multiWord.ms/1000)<0.18);}
  for(const r of wordRenditions.slice(1))assert.ok(r.silence>=950,'manual word gap is at least 1 second');
  const multiAyah=await timedPage.evaluate(()=>({n:window.__timedPlayCount,src:window.__timedAudio.src}));
  await timedPage.getByRole('button',{name:'إعادة الآية',exact:true}).click();
  await timedPage.waitForFunction(n=>window.__timedPlayCount>=n+2,multiAyah.n,{timeout:30000});
  await holding.waitFor({timeout:30000});
  const ayahRenditions=await timedPage.evaluate(n=>window.__timedStarts.slice(n),multiAyah.n);
  assert.equal(ayahRenditions.length,2,'exactly two repetitions of ayah before meaning hold');
  for(const r of ayahRenditions){assert.equal(r.src,multiAyah.src);assert.equal(r.time,0);}
  console.log('PASS: independent repetition counts replay the exact word three times and the exact ayah twice');

  const skipped=await timedPage.evaluate(()=>window.__timedPlayCount);
  await timedPage.getByRole('button',{name:'متابعة التلاوة الآن',exact:true}).click();
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n,skipped,{timeout:1500});
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n&&window.__timedAudio?.paused&&document.querySelector('[data-ghareeb-timed-status="holding"]'),skipped,{timeout:30000});
  await timedPage.getByRole('button',{name:'إيقاف التلاوة',exact:true}).click();
  const stopped=await timedPage.evaluate(()=>window.__timedPlayCount);
  await timedPage.waitForTimeout(3300);
  assert.equal(await timedPage.evaluate(()=>window.__timedPlayCount),stopped);
  assert.equal(await timedPage.evaluate(()=>window.__timedAudio.paused),true);
  await playButton.waitFor();
  assert.equal(await timedPage.getByRole('button',{name:'إعادة الكلمة',exact:true}).isEnabled(),true);
  assert.equal(await timedPage.getByRole('button',{name:'إعادة الآية',exact:true}).isEnabled(),true);
  const seen=timedPage.locator('[data-meaning-state="seen"]').first(),unseen=timedPage.locator('[data-meaning-state="unseen"]').first();
  await seen.waitFor({timeout:4000});await unseen.waitFor({timeout:4000});
  assert.notEqual(await seen.evaluate(e=>getComputedStyle(e).color),await unseen.evaluate(e=>getComputedStyle(e).color));
  const storedSeen=await timedPage.evaluate(()=>JSON.parse(localStorage.getItem('ghareeb-seen-v1-free-p2')||'[]'));
  assert.ok(storedSeen.length>0);
  await ayahRepeatCount.selectOption('5');
  const beforeCancel=await timedPage.evaluate(()=>window.__timedPlayCount);
  await timedPage.getByRole('button',{name:'إعادة الآية',exact:true}).click();
  await timedPage.waitForFunction(n=>window.__timedPlayCount>n,beforeCancel,{timeout:15000});
  await timedPage.getByRole('button',{name:'إيقاف التلاوة',exact:true}).click();
  const cancelCount=await timedPage.evaluate(()=>window.__timedPlayCount);
  await timedPage.waitForTimeout(1800);
  assert.equal(await timedPage.evaluate(()=>window.__timedPlayCount),cancelCount,'stopping cancels pending repeat renditions');
  assert.equal(await timedPage.locator('[data-repeat-progress]').count(),0);
  await ayahRepeatCount.selectOption('2');
  console.log('PASS: stop cancels remaining repetitions');
  const savedCheckpoint=await timedPage.evaluate(()=>JSON.parse(localStorage.getItem('ghareeb-timed-checkpoint-free')||'null'));
  assert.equal(savedCheckpoint.page,2);assert.equal(savedCheckpoint.reciterId,'timed-husary');
  // The normal play button should repeat the current word without any replay click.
  const automaticCount=timedPage.getByLabel('عدد مرات التكرار التلقائي للكلمة');
  assert.equal(await automaticCount.inputValue(),'0');
  await automaticCount.selectOption('3');
  const gap=timedPage.getByLabel('الفاصل بين تكرارات الكلمة');
  assert.equal(await gap.inputValue(),'1');await gap.selectOption('1.5');
  await timedPage.getByRole('button',{name:'أدوات القراءة',exact:true}).click();
  const autoBefore=await timedPage.evaluate(()=>window.__timedPlayCount);
  await timedPage.getByRole('button',{name:'التلاوة من بداية الصفحة',exact:true}).click();
  await holding.waitFor({timeout:30000});
  const autoPlayed=await timedPage.evaluate(n=>({starts:window.__timedStarts.slice(n),checkpoint:JSON.parse(localStorage.getItem('ghareeb-timed-checkpoint-free'))}),autoBefore);
  const repeats=autoPlayed.starts.slice(-2);
  assert.equal(repeats.length,2);
  assert.equal(repeats[0].src,repeats[1].src);
  for(const r of repeats){assert.ok(Math.abs(r.time-autoPlayed.checkpoint.startMs/1000)<0.18);assert.ok(r.silence>=1450,'automatic word gap is at least 1.5 seconds');}
  const srcStarts=autoPlayed.starts.filter(r=>r.src===repeats[0].src);
  assert.equal(srcStarts.length,3,'normal first rendition plus two automatic repeats');
  await timedPage.getByRole('button',{name:'إيقاف التلاوة',exact:true}).click();
  await timedPage.getByLabel('مدة التوقف عند المعنى').selectOption('0');
  await timedPage.getByRole('button',{name:'أدوات القراءة',exact:true}).click();
  await timedPage.getByRole('button',{name:'التلاوة من بداية الصفحة',exact:true}).click();
  await timedPage.locator('[data-repeat-gap="true"]').waitFor({timeout:30000});
  const waitingCount=await timedPage.evaluate(()=>window.__timedPlayCount);
  assert.equal(await timedPage.evaluate(()=>window.__timedAudio.paused),true);
  await timedPage.waitForTimeout(150);
  assert.equal(await timedPage.evaluate(()=>window.__timedPlayCount),waitingCount);
  await timedPage.getByRole('button',{name:'إيقاف التلاوة',exact:true}).click();
  const automaticStop=await timedPage.evaluate(()=>window.__timedPlayCount);
  await timedPage.waitForTimeout(1800);
  assert.equal(await timedPage.evaluate(()=>window.__timedPlayCount),automaticStop);
  assert.equal(await timedPage.locator('[data-repeat-progress]').count(),0);
  await timedPage.getByLabel('مدة التوقف عند المعنى').selectOption('3');
  await timedPage.reload({waitUntil:'domcontentloaded'});
  await automaticCount.waitFor({timeout:60000});
  assert.equal(await automaticCount.inputValue(),'3');assert.equal(await gap.inputValue(),'1.5');
  await automaticCount.selectOption('0');
  console.log('PASS: automatic word repetition with configurable silence, independent of meaning pause, finite count, safe cancellation during gap and persistence');
  // Enable automatic focus and verify that not even a restore button remains.
  await timedPage.getByRole('button',{name:'أدوات القراءة',exact:true}).click();
  await timedPage.getByLabel('إخفاء الأزرار تلقائيًا عند القراءة').check();
  await timedPage.getByRole('button',{name:'تم',exact:true}).click();
  await playButton.click();
  await timedPage.locator('[data-ghareeb-focus="true"]').waitFor();
  assert.equal(await timedPage.locator('[data-ghareeb-dock]').count(),0);
  assert.equal(await timedPage.locator('[data-ghareeb-header]').count(),0);
  assert.equal(await timedPage.getByRole('button',{name:/التلاوة مع إظهار الغريب/}).count(),0);
  await timedPage.locator('[data-ghareeb-reader-surface]').click({position:{x:8,y:8}});
  await timedPage.getByRole('button',{name:'إيقاف التلاوة',exact:true}).click();
  console.log('PASS: automatic page-only focus, tap to restore, saved checkpoint and safe stop');
  await timedPage.reload({waitUntil:'domcontentloaded'});
  await timedPage.locator('[data-meaning-seen="true"]').first().waitFor({timeout:60000});
  console.log('PASS: seen colors persisted after stop and reload');
  assert.equal(await wordRepeatCount.inputValue(),'3');assert.equal(await ayahRepeatCount.inputValue(),'2');
  console.log('PASS: both repetition counts persisted after reload');
  assert.deepEqual(errors,[]);
  await timedContext.close();
  console.log('PASS: immediate continue and stop cancel the outstanding meaning pause');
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
