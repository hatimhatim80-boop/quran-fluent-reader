import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as Binary } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { AyahDownloadJob, countLocal, downloadAyah, playAyah, playAyahSequence, resolveSource, stopAudio } from '@/services/quranAudio';

const native = vi.hoisted(() => ({get:vi.fn(),files:new Map<string,string>()}));
vi.mock('@capacitor/core',()=>({
  Capacitor:{isNativePlatform:()=>true,getPlatform:()=>'android'},
  CapacitorHttp:{get:native.get},
}));
vi.mock('@capacitor/filesystem',()=>({
  Directory:{Data:'DATA'}, Encoding:{UTF8:'UTF-8'},
  Filesystem:{
    stat:async ({path}:{path:string}) => ({size:Buffer.from(native.files.get(path)||'','base64').length}),
    mkdir:async()=>{},
    readFile:async ({path}:{path:string})=>({data:native.files.get(path)}),
    writeFile:async ({path,data}:{path:string,data:string})=>{native.files.set(path,data);},
  },
}));

const ayah={surah:6,ayah:158};
const url='https://cdn.islamic.network/quran/audio/128/ar.mahermuaiqly/947.mp3';
const sample=process.env.QFR_PLAY_TEST_MP3 ? readFileSync(process.env.QFR_PLAY_TEST_MP3) :
  Buffer.concat([Buffer.from('ID3'),Buffer.alloc(8500,1)]);
const response={data:sample.toString('base64').replace(/(.{76})/g,'$1\n'),status:200,
  headers:{'Content-Type':'audio/mpeg','Content-Length':String(sample.length)}};
const play=vi.fn();
const blobs=new Map<string,Binary>();
let player: HTMLAudioElement;
let sequence=0;
class SimulatedAudio extends EventTarget {
  src=''; loop=true; currentTime=0;
  play(){player=this as unknown as HTMLAudioElement;play(this.src);return Promise.resolve();}
  removeAttribute(){this.src='';}
  pause(){}
}
describe('Muaiqly 6:158 Android playback',()=>{
  beforeEach(()=>{
    native.files.clear();play.mockReset();
    native.get.mockReset().mockResolvedValue(response);
    vi.stubGlobal('Audio',SimulatedAudio);
    vi.stubGlobal('Blob',Binary);
    vi.stubGlobal('FileReader',class {
      result=''; onload=()=>{};
      async readAsDataURL(blob: Binary) {
        this.result='data:audio/mpeg;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();
      }
    });
    vi.stubGlobal('URL',Object.assign(class extends URL {},{
      createObjectURL(blob:Binary){const id='blob:verse-'+(++sequence);blobs.set(id,blob);return id;},
      revokeObjectURL(id:string){blobs.delete(id);},
    }));
  });
  afterEach(()=>{stopAudio();vi.unstubAllGlobals();blobs.clear();});

  it('starts once with a complete immutable verse, including during buffering at 23s',async()=>{
    expect(resolveSource('muaiqly',ayah)?.url).toBe(url);
    const task=playAyah('muaiqly',6,158);
    await vi.waitFor(()=>expect(play).toHaveBeenCalledOnce());
    expect(native.get).toHaveBeenCalledWith(expect.objectContaining({url,responseType:'arraybuffer'}));
    expect(player.loop).toBe(false);
    const src=player.src;
    const played=Buffer.from(await blobs.get(src)!.arrayBuffer());
    expect(played.equals(sample)).toBe(true);
    player.currentTime=23;
    for(const event of ['waiting','stalled','canplay','timeupdate','playing'])player.dispatchEvent(new Event(event));
    expect(player.currentTime).toBe(23);expect(player.src).toBe(src);
    expect(play).toHaveBeenCalledOnce();expect(native.get).toHaveBeenCalledOnce();
    player.dispatchEvent(new Event('ended'));
    expect(await task).toEqual({played:1,failed:0,notDownloaded:false});
    expect(native.files.size).toBe(0);
    expect(blobs.size).toBe(0);
    console.log('PASS 6:158 entire Android bridge payload',played.length,'bytes, one play, no rewinds');
  });
  it('replays a saved ayah without a network or WebView range request',async()=>{
    expect(await downloadAyah('muaiqly',ayah)).toBe(true);
    expect(await countLocal('muaiqly',[ayah])).toBe(1);
    native.get.mockRejectedValue(new Error('offline'));
    const task=playAyah('muaiqly',6,158);
    await vi.waitFor(()=>expect(play).toHaveBeenCalledOnce());
    expect(native.get).toHaveBeenCalledOnce();
    expect(Buffer.from(await blobs.get(player.src)!.arrayBuffer()).equals(sample)).toBe(true);
    player.dispatchEvent(new Event('ended'));expect((await task).played).toBe(1);
  });
  it('does not resume stale audio received after Stop or another request',async()=>{
    let release!:(r:typeof response)=>void;
    native.get.mockReturnValueOnce(new Promise(r=>{release=r;}));
    const old=playAyah('muaiqly',6,158);
    await vi.waitFor(()=>expect(native.get).toHaveBeenCalledOnce());
    stopAudio();
    release(response);
    expect((await old).played).toBe(0);
    expect(play).not.toHaveBeenCalled();
    expect(blobs.size).toBe(0);
  });
  it('advances to the next verse exactly once and only after ended',async()=>{
    const task=playAyahSequence('muaiqly',[ayah,{surah:6,ayah:159}]);
    await vi.waitFor(()=>expect(play).toHaveBeenCalledOnce());
    player.dispatchEvent(new Event('timeupdate'));
    expect(native.get).toHaveBeenCalledOnce();
    player.dispatchEvent(new Event('ended'));
    await vi.waitFor(()=>expect(play).toHaveBeenCalledTimes(2));
    expect(native.get.mock.calls[1][0].url).toMatch(/948\.mp3$/);
    player.dispatchEvent(new Event('ended'));
    expect((await task).played).toBe(2);expect(blobs.size).toBe(0);
  });
  it('rejects partial, truncated and invalid responses and never reports them as saved',async()=>{
    for(const bad of [{...response,status:206},{...response,headers:{'content-length':'2301'}},
        {...response,headers:{'content-type':'text/html'}},{...response,data:Buffer.alloc(5000).toString('base64'),headers:{}}]) {
      native.get.mockResolvedValue(bad);
      expect(await downloadAyah('muaiqly',ayah)).toBe(false);
    }
    const job=new AyahDownloadJob('muaiqly',[ayah],()=>{});
    expect(await job.run()).toMatchObject({done:0,total:1,failed:1});
    expect((await playAyah('muaiqly',6,158)).failed).toBe(1);
    expect(await countLocal('muaiqly',[ayah])).toBe(0);
    expect(play).not.toHaveBeenCalled();
  });
});
