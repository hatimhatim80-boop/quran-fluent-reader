import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRecitationAnswer } from '@/hooks/useRecitationAnswer';
import { useSpeech } from '@/hooks/useSpeech';

const mock = vi.hoisted(() => {
  const events = new Map<string, (data: Record<string, unknown>) => void>();
  const plugin = {
    available: vi.fn(),
    checkMicPermission: vi.fn(),
    requestMicPermission: vi.fn(),
    addListener: vi.fn(async (key, fn) => { events.set(key, fn); return { remove() { events.delete(key); } }; }),
    updateReviewHints: vi.fn(async () => {}),
    getLastPartialResult: vi.fn(async () => ({ text: '' })),
    stop: vi.fn(),
    forceStop: vi.fn(async () => {}),
    start: vi.fn(async () => {}),
    dictate: vi.fn(),
  };
  return { plugin, events };
});
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true },
  registerPlugin: () => new Proxy(mock.plugin, {
    get(target, key, receiver) {
      if (key === 'then') throw new Error('Do not resolve Capacitor plugin proxies as promises');
      return Reflect.get(target, key, receiver);
    },
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const verse = 'لا يُحِبُّ اللَّهُ الجَهرَ بِالسّوءِ مِنَ القَولِ إِلّا مَن ظُلِمَ وَكانَ اللَّهُ سَميعًا عَليمًا';
const heard = 'لا يحب الله الجهر بالسوء من القول إلا من ظلم وكان الله سميعا عليما';
const complete = vi.fn();
let answer: ReturnType<typeof useRecitationAnswer>;
let parent: ReturnType<typeof useSpeech>;
let root: ReturnType<typeof createRoot>;
function Harness({ words }: { words: string }) {
  parent = useSpeech();
  answer = useRecitationAnswer({ words: words.split(' '), onComplete: complete });
  return null;
}
async function render(words = verse) {
  await act(async () => { root.render(React.createElement(Harness, { words })); });
}

describe('Android microphone bridge with simulated Android callbacks', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mock.events.clear();
    mock.plugin.available.mockResolvedValue({available:true});
    mock.plugin.checkMicPermission.mockResolvedValue({microphone:'prompt'});
    mock.plugin.requestMicPermission.mockResolvedValue({microphone:'granted'});
    mock.plugin.stop.mockImplementation(async () => {
      mock.events.get('listeningState')?.({state:'stopped'});
    });
    root = createRoot(document.createElement('div'));
    await render();
  });
  afterEach(async () => { await act(async () => { root.unmount(); }); });

  it('accepts 4:148 in order after the parent screen stops its own recorder', async () => {
    await act(async () => { expect(await answer.start()).toBe(true); });
    expect(mock.plugin.requestMicPermission).toHaveBeenCalledOnce();
    await act(async () => { await parent.stop(); });
    expect(mock.plugin.stop).not.toHaveBeenCalled();
    await act(async () => {
      mock.events.get('listeningState')?.({state:'speaking'});
      mock.events.get('partialResults')?.({text:'لا يحب الله'});
    });
    expect(answer.detected).toBe(true);
    expect(answer.position).toBe(3);
    expect(complete).not.toHaveBeenCalled();
    await act(async () => { mock.events.get('segmentResults')?.({text: heard}); });
    expect(answer.completed).toBe(true);
    expect(complete).toHaveBeenCalledOnce();
  });

  it('receives the last result after tapping Stop even with no partial result', async () => {
    await render('الجَهرَ بِالسّوءِ');
    mock.plugin.stop.mockImplementation(async () => {
      await Promise.resolve();
      mock.events.get('segmentResults')?.({text:'الجهر بالسوء'});
      mock.events.get('listeningState')?.({state:'stopped'});
    });
    await act(async () => { await answer.start(); });
    await act(async () => { await answer.stop(); });
    expect(complete).toHaveBeenCalledOnce();
    expect(answer.completed).toBe(true);
    expect(answer.lastHeard).toBe('الجهر بالسوء');
  });

  it('keeps the answer hidden when permission is denied and offers system dictation', async () => {
    mock.plugin.requestMicPermission.mockResolvedValue({microphone:'denied'});
    await act(async () => { expect(await answer.start()).toBe(false); });
    expect(answer.permissionDenied).toBe(true);
    expect(answer.error).toContain('إذن');
    expect(mock.plugin.start).not.toHaveBeenCalled();
    mock.plugin.dictate.mockResolvedValue({text:'من القول'});
    await act(async () => { await answer.dictate(); });
    expect(complete).not.toHaveBeenCalled();
    mock.plugin.dictate.mockResolvedValue({text:heard});
    await act(async () => { await answer.dictate(); });
    expect(complete).toHaveBeenCalledOnce();
  });

  it('pauses at a missing word and resumes from that exact blank', async () => {
    await act(async () => { await answer.start(); });
    await act(async () => { mock.events.get('partialResults')?.({text:'لا يحب الله الجهر بالخير من القول'}); });
    expect(answer.position).toBe(4);
    expect(answer.completed).toBe(false);
    await act(async () => { await answer.stop(); });
    expect(answer.position).toBe(4);
    await act(async () => { expect(await answer.start()).toBe(true); });
    expect(answer.position).toBe(4);
    await act(async () => { mock.events.get('partialResults')?.({text:'بالسوء من القول'}); });
    expect(answer.position).toBe(7);
    await act(async () => { await answer.reset(); });
    expect(answer.position).toBe(0);
    expect(complete).not.toHaveBeenCalled();
  });

  it('requires the correct word after an error even for similar words', async () => {
    await render('سميعًا عليمًا');
    await act(async () => { await answer.start(); });
    await act(async () => { mock.events.get('partialResults')?.({text:'سميعا عظيما'}); });
    expect(answer.position).toBe(1);
    expect(complete).not.toHaveBeenCalled();
    await act(async () => { mock.events.get('partialResults')?.({text:'سميعا عليما'}); });
    expect(answer.completed).toBe(true);
    expect(complete).toHaveBeenCalledOnce();
  });

  it('processes fourteen two-word Android finals across a pause without a new tap', async () => {
    const second = 'إن تبدوا خيرا أو تخفوه أو تعفوا عن سوء فإن الله كان عفوا قديرا';
    await render(verse + ' ' + second);
    await act(async () => { expect(await answer.start()).toBe(true); });
    expect(mock.plugin.start).toHaveBeenCalledWith(expect.objectContaining({continuousReview:true,language:'ar-SA'}));
    const tokens = (heard + ' ' + second).split(' ');
    const final = mock.events.get('segmentResults')!;
    const state = mock.events.get('listeningState')!;
    await act(async () => {
      mock.events.get('partialResults')?.({text:'لا يحب'});
      final({text:'لا يحب'});
      state({state:'restarting'});
      state({state:'restarting'});
      state({state:'restarting'});
      state({state:'listening'});
    });
    expect(answer.position).toBe(2);
    expect(answer.isListening).toBe(true);
    expect(mock.plugin.stop).not.toHaveBeenCalled();
    await act(async () => {
      for (let i=2;i<tokens.length;i+=2) {
        final({text:tokens.slice(i,i+2).join(' ')});
        if (i===12) state({state:'restarting'});
      }
    });
    expect(answer.position).toBe(28);
    expect(answer.completed).toBe(true);
    expect(mock.plugin.start).toHaveBeenCalledTimes(1);
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('uses a matching alternate and ignores late packets after stop and resume', async () => {
    await act(async () => { await answer.start(); });
    const old = mock.events.get('partialResults')!;
    await act(async () => {
      old({text:'لا يحب'});
      old({text:'لا يحب غير', alternatives:['لا يحب غير','لا يحب الله الجهر']});
    });
    expect(answer.position).toBe(4);
    await act(async () => { await answer.stop(); });
    await act(async () => { await answer.start(); });
    await act(async () => { old({text:heard}); });
    expect(answer.position).toBe(4);
    await act(async () => { mock.events.get('segmentResults')!({text:'بالسوء من القول'}); });
    expect(answer.position).toBe(7);
  });

  it('counts repeated words in separate results but not a repeated interim and its final', async () => {
    await render('دَكًّا دَكًّا');
    await act(async () => { await answer.start(); });
    await act(async () => {
      mock.events.get('partialResults')!({text:'دكا'});
      mock.events.get('partialResults')!({text:'دكا'});
      mock.events.get('segmentResults')!({text:'دكا'});
    });
    expect(answer.position).toBe(1);
    await act(async () => { mock.events.get('segmentResults')!({text:'دكا'}); });
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it('keeps listening after a clipped 7:23 opening and accepts a correction alone', async () => {
    await render('قَالَا رَبَّنَا ظَلَمۡنَآ أَنفُسَنَا وَإِن لَّمۡ تَغۡفِرۡ لَنَا وَتَرۡحَمۡنَا لَنَكُونَنَّ مِنَ ٱلۡخَٰسِرِينَ');
    await act(async () => { expect(await answer.start()).toBe(true); });
    await act(async () => {
      mock.events.get('segmentResults')!({text:'قال ربنا'});
      mock.events.get('listeningState')?.({state:'restarting'});
      mock.events.get('segmentResults')!({text:'ظلمنا أنفسنا وإن لم تغفر لنا وترحمنا لنكونن من الخاسرين'});
    });
    expect(answer.position).toBe(12);
    expect(answer.completed).toBe(false);
    expect(answer.unconfirmed).toBe(0);
    expect(answer.isListening).toBe(true);
    expect(complete).not.toHaveBeenCalled();
    await act(async () => { mock.events.get('segmentResults')!({text:'قالا'}); });
    expect(answer.completed).toBe(true);
    expect(answer.unconfirmed).toBeNull();
    expect(complete).toHaveBeenCalledOnce();
  });

  it('refreshes mid-verse hints at a native turn boundary without a second Start', async () => {
    await render('فَٱجۡعَلۡ أَفۡ‍ِٔدَةٗ مِّنَ ٱلنَّاسِ');
    await act(async () => { expect(await answer.start()).toBe(true); });
    await act(async () => {
      mock.events.get('segmentResults')!({text:'فاجعل أفئدة'});
      mock.events.get('listeningState')!({state:'restarting'});
    });
    expect(answer.position).toBe(2);
    expect(mock.plugin.updateReviewHints).toHaveBeenCalledWith({contextualStrings:expect.arrayContaining(['من الناس'])});
    expect(mock.plugin.start).toHaveBeenCalledOnce();
    await act(async () => { mock.events.get('partialResults')!({text:'من الناس'}); });
    expect(answer.completed).toBe(true);
  });

  it('prepares for the pause in 6:158 while preserving the previous partial and live mic',async()=>{
    await render('رَبِّكَۗ يَوۡمَ يَأۡتِي بَعۡضُ ءَايَٰتِ رَبِّكَ');
    await act(async()=>{expect(await answer.start()).toBe(true);});
    const state=mock.events.get('listeningState')!;
    const partial=mock.events.get('partialResults')!;
    await act(async()=>{partial({text:'ربك'});state({state:'phraseEnd'});});
    expect(answer.position).toBe(1);
    expect(mock.plugin.updateReviewHints).toHaveBeenCalledWith({contextualStrings:expect.arrayContaining(['يوم يأتي'])});
    await act(async()=>{state({state:'newPhrase'});partial({text:'يو'});state({state:'restarting'});});
    expect(answer.position).toBe(1);
    await act(async()=>{partial({text:'م'});});
    expect(answer.position).toBe(2);
    expect(answer.isListening).toBe(true);
    await act(async()=>{partial({text:'يأتي بعض آيات ربك'});});
    expect(answer.completed).toBe(true);
    expect(mock.plugin.start).toHaveBeenCalledOnce();
  });

  it('prepares the connected phrase at waqf and preserves a split sun-letter word over a restart', async () => {
    await render('لَفِسۡقٞۗ وَإِنَّ ٱلشَّيَٰطِينَ لَيُوحُونَ');
    await act(async () => { expect(await answer.start()).toBe(true); });
    const state=mock.events.get('listeningState')!;
    const partial=mock.events.get('partialResults')!;
    await act(async () => { partial({text:'لفسق'}); });
    expect(answer.position).toBe(1);
    expect(mock.plugin.updateReviewHints).toHaveBeenCalledWith({
      contextualStrings:expect.arrayContaining(['وإن الشياطين']),
    });
    await act(async () => {
      state({state:'phraseEnd'});
      state({state:'restarting'});
      partial({text:'وإن الشيا'});
    });
    expect(answer.position).toBe(2);
    await act(async () => {
      state({state:'restarting'});
      partial({text:'طين ليوحون'});
    });
    expect(answer.position).toBe(4);
    expect(answer.completed).toBe(true);
    expect(complete).toHaveBeenCalledOnce();
    expect(mock.plugin.start).toHaveBeenCalledOnce();
  });

  it('ignores a delayed result after the expected words change', async () => {
    let finish!: (value: {text: string}) => void;
    mock.plugin.dictate.mockImplementation(() => new Promise(resolve => {finish = resolve;}));
    let pending!: Promise<void>;
    await act(async () => { pending = answer.dictate(); });
    await render('الحمد لله');
    await act(async () => { finish({text:'الحمد لله'}); await pending; });
    expect(complete).not.toHaveBeenCalled();
    expect(answer.position).toBe(0);
  });
});
