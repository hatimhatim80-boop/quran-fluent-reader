// Optional, network-dependent integration check for the network edition.
// Only aggregate diagnostics are logged. No recording is saved or packaged.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
const endpoint = 'https://cdn.islamic.network/quran/audio/128/ar.mahermuaiqly/947.mp3'; // Al-An'am 6:158
const get = async headers => {
  const r = await fetch(endpoint, {headers, signal:AbortSignal.timeout(20000)});
  const body = Buffer.from(await r.arrayBuffer());
  const info = Object.fromEntries(['content-type','content-length','content-range','access-control-allow-origin','accept-ranges','content-encoding'].map(h=>[h,r.headers.get(h)]));
  console.log('CDN',r.status,JSON.stringify(info),body.length,'bytes');
  return {r,body};
};
let {r,body} = await get({});
if (r.status !== 200 || body.length < 2048) throw new Error('CDN unavailable for this runner');
const full = body;
const offset = Math.trunc(full.length*0.52);
try {
  const part=await get({Range:'bytes='+offset+'-', Origin:'https://localhost'});
  console.log('BYTE RANGE',offset, 'correct tail',part.body.equals(full.subarray(offset)), 'sent whole file',part.body.equals(full));
  const web=await get({Origin:'https://localhost'});
  console.log('FULL identical from WebView origin',web.body.equals(full));
} catch (e) { console.log('range check unavailable',e.message); }
const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
try {
  const page=await browser.newPage();
  const metrics=await page.evaluate(async encoded=>{
    const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const ctx=new OfflineAudioContext(1,1,16000);
    const audio=await ctx.decodeAudioData(bytes.buffer.slice(0));
    const values=audio.getChannelData(0);
    // Compare 4s of initial speech to all later positions, including across
    // an MP3 re-encode. A duplicated prefix has a near-identical envelope.
    const energy=[];
    for (let j=0;j+160<=values.length;j+=160) {
      let sum=0;
      for(let k=j;k<j+160;k++)sum+=values[k]**2;
      energy.push(Math.log(0.00001+sum/160));
    }
    const start=Math.max(0,energy.findIndex(e=>e>Math.log(0.0004)));
    function corr(b){
      let ax=0,ay=0,c=0,s=0,t=0;
      const n=400;
      for(let i=0;i<n;i++){
        const x=energy[start+i],y=energy[b+i];
        ax+=x; ay+=y; c+=x*y; s+=x*x;t+=y*y;
      }
      return (n*c-ax*ay)/Math.sqrt((n*s-ax**2)*(n*t-ay**2));
    }
    let peak=-1, at=0;
    for(let b=start+450;b<energy.length-400;b++) {
      const match=corr(b);
      if(match>peak){peak=match;at=b;}
    }
    const el=new Audio();
    const url=URL.createObjectURL(new Blob([bytes],{type:'audio/mpeg'}));
    el.src=url;
    el.playbackRate=4;
    let last=0, regressions=0, starts=0;
    el.addEventListener('timeupdate',()=>{if(el.currentTime+0.2<last)regressions++;last=el.currentTime;});
    el.addEventListener('play',()=>{starts++;});
    const ended=new Promise((resolve,reject)=>{
      el.onended=resolve;el.onerror=()=>reject(Error('decode failed'));
      setTimeout(()=>reject(Error('timeout')),25000);
    });
    await el.play();await ended;
    URL.revokeObjectURL(url);
    return {duration:audio.duration,openingCorrelation:peak,similarAt:at/100,starts,regressions,end:el.currentTime};
  },full.toString('base64'));
  console.log('Decoded 6:158',JSON.stringify(metrics));
  assert.equal(metrics.regressions,0);
  assert.equal(metrics.starts,1);
  assert.ok(metrics.openingCorrelation<0.92,'possible repeated introduction inside recording');
  console.log('PASS 6:158 in-memory playback');
} finally { await browser.close(); }
