import { reviewGlyphs, dictationHint, endsAtWaqf } from '@/utils/reviewText';
import { normalizeArabic } from '@/utils/recitation/quranHelpers';
import { previousAyahRef, nextAyahRef } from '@/utils/pageAyahRefs';
import { readFileSync } from 'node:fs';
import { parseMushafText } from '@/utils/quranParser';
import { tokenizeReviewPage } from '@/utils/reviewPageTokens';
import { describe, it, expect } from 'vitest';
import { ReviewStream } from '@/utils/recitation/reviewStream';

function positions(passage: string, parts: string[], runs?: number[]) {
  const engine = new ReviewStream(passage.split(' '), runs);
  return parts.map(part => engine.accept({alternatives:[part], isFinal:true}));
}
describe('review alignment across phone recognition turns', () => {
  it('resumes through different Hafs and dictation spellings', () => {
    expect(positions('وَأَقِيمُواْ ٱلصَّلَوٰةَ وَءَاتُواْ ٱلزَّكَوٰةَ', ['وأقيموا الصلاة','وآتوا الزكاة'])).toEqual([2,4]);
    expect(positions('ٱلۡحَمۡدُ لِلَّهِ رَبِّ ٱلۡعَٰلَمِينَ', ['الحمد لله','رب العالمين'])).toEqual([2,4]);
    expect(positions('ٱلصِّرَٰطَ ٱلۡمُسۡتَقِيمَ', ['ال صراط','المستقيم'])).toEqual([1,2]);
  });

  it('keeps letter names split across final results', () => {
    expect(positions('الٓمٓ ذَٰلِكَ ٱلۡكِتَٰبُ',['ألف','لام','ميم','ذلك الكتاب'])).toEqual([0,0,1,3]);
  });

  it('allows merged tokens only within contiguous spans of an ayah', () => {
    expect(positions('هُوَ ٱلَّذِي خَلَقَ',['هوالذيخلق'])).toEqual([3]);
    expect(positions('هُوَ ٱلَّذِي',['هوالذي'],[1,2])).toEqual([0]);
  });

  it('does not fill different Quran words or count repeated text twice', () => {
    expect(positions('خَٰلِدُونَ',['خالدين','خالدون'])).toEqual([0,1]);
    expect(positions('سَمِيعًا عَلِيمًا',['سميعا عظيما','عليما'])).toEqual([1,2]);
    const stream = new ReviewStream(['دكا','دكا']);
    expect(stream.accept({alternatives:['دكا'], isFinal:false})).toBe(1);
    expect(stream.accept({alternatives:['دكا'], isFinal:true})).toBe(1);
    expect(stream.accept({alternatives:['دكا'], isFinal:true})).toBe(2);
  });
});

describe('Al-Araf 7:23 in the packaged mushaf', () => {
  const page = parseMushafText(readFileSync('public/data/mushaf.txt', 'utf8'))[152];
  const parsed = tokenizeReviewPage(page.text, page.pageNumber);
  const verse = parsed.ayahGroups[0].map(t => t.text);
  const tail = 'وإن لم تغفر لنا وترحمنا لنكونن من الخاسرين';
  const frame = (s: ReviewStream, text: string, isFinal = true) => s.accept({alternatives:[text],isFinal});

  it('reveals the exact dual immediately and keeps exact alternate spellings', () => {
    expect(parsed.verseNumbers[0]).toBe(23);
    expect(verse.length).toBe(12);
    const s = new ReviewStream(verse);
    expect(s.hints()).toContain('قالا ربنا ظلمنا');
    expect(frame(s,'قالا',false)).toBe(1);
    expect(frame(s,'قالا ربنا ظلمنا أنفسنا ' + tail)).toBe(12);
    expect(s.unconfirmed).toBeNull();
    const alt = new ReviewStream(verse);
    expect(alt.accept({alternatives:['قال ربنا ظلمنا','قالا ربنا ظلمنا'],isFinal:false})).toBe(3);
    expect(alt.unconfirmed).toBeNull();
    expect(positions(verse.join(' '),['قا','لا','ربنا ظلمنا'])).toEqual([0,1,3]);
    expect(positions(verse.join(' '),['قالاربنا','ظلمنا'])).toEqual([2,3]);
  });

  it.each(['قال','قالوا','قاله',''])('requires two anchors and marks %s for review until corrected', first => {
    const s = new ReviewStream(verse);
    expect(frame(s,first + ' ربنا')).toBe(0);
    s.accept({alternatives:[],isFinal:true});
    expect(frame(s,'ظلمنا أنفسنا')).toBe(4);
    expect(s.unconfirmed).toBe(0);
    expect(frame(s,tail)).toBe(12);
    for (const word of ['قال','قالوا','قال اهبطوا']) {
      frame(s,word);
      expect(s.unconfirmed).toBe(0);
    }
    expect(frame(s,'قالا')).toBe(12);
    expect(s.unconfirmed).toBeNull();
  });

  it('keeps progress through partial packets and a corrected hypothesis', () => {
    const s = new ReviewStream(verse);
    expect(frame(s,'قال ربنا',false)).toBe(0);
    expect(frame(s,'ظلمنا أنفسنا',false)).toBe(4);
    expect(s.unconfirmed).toBe(0);
    expect(frame(s,'قالا ربنا ظلمنا أنفسنا ' + tail)).toBe(12);
    expect(s.unconfirmed).toBeNull();
  });

  it('does not count a guess or cross unrelated word runs or accept the next ayah instead', () => {
    const s = new ReviewStream(verse);
    for (const guess of ['قال','قالوا','قال اهبطوا','قال ربنا اغفر','قال ربنا أنفسنا']) {
      expect(frame(s,guess)).toBe(0);
      expect(s.unconfirmed).toBeNull();
    }
    expect(positions('قالا ربنا ظلمنا', ['قال ربنا ظلمنا'], [1,1,2])).toEqual([0]);
    const following = parsed.ayahGroups[1].slice(0,2).map(t=>t.text);
    const both = new ReviewStream([...verse, ...following], [...verse.map(()=>1),2,2]);
    expect(frame(both,'ربنا ظلمنا أنفسنا ' + tail)).toBe(12);
    expect(frame(both,'قال اهبطوا')).toBe(14);
    expect(both.unconfirmed).toBe(0);
    expect(frame(both,'قالا')).toBe(14);
    expect(both.unconfirmed).toBeNull();
  });
});

describe('Hafs joiners and adjacent audio', () => {
  const pages = parseMushafText(readFileSync('public/data/mushaf.txt', 'utf8'));
  it('keeps the original 14:37 word and seats the hamza on a visible stroke', () => {
    const page=pages[259];
    const tokens=tokenizeReviewPage(page.text,260);
    const words=tokens.ayahGroups[tokens.verseNumbers.indexOf(37)];
    const original=words.find(t=>t.text.includes('فۡ\u200dِٔد'))!;
    expect(original.text).toBe('أَفۡ\u200dِٔدَةٗ');
    expect(reviewGlyphs(original.text)).toBe('أَفۡـِٔدَةٗ');
    expect(dictationHint(original.text)).toBe('أفئدة');
    const stream = new ReviewStream(words.slice(words.indexOf(original),words.indexOf(original)+4).map(t=>t.text));
    expect(stream.hints()).toContain('أفئدة');
    expect(stream.accept({alternatives:['أفكار'],isFinal:false})).toBe(0);
    expect(stream.accept({alternatives:['أفئدة من الناس تهوي'],isFinal:false})).toBe(4);
  });
  it('never turns a joiner into a word boundary anywhere in the shipped Quran',()=>{
    const tokens=pages.flatMap(p=>p.text.split(/\s+/).filter(w=>w.includes('\u200d')));
    expect(tokens.length).toBeGreaterThan(500);
    for(const word of tokens) {
      expect(normalizeArabic(word)).not.toContain(' ');
      expect(reviewGlyphs(word).replace(/ـ/g,'')).toBe(word.replace(/\u200d(?=[\u0654\u0655\u06e7\u06e8])|ـ/g,''));
    }
    expect(positions('أَفۡ‍ِٔدَةٗ يَسۡ‍َٔلُونَكَ شَيۡ‍ٔٗا',['أفئدة','يسألونك','شيئا'])).toEqual([1,2,3]);
  });
  it('stays inside a surah unless explicitly enabled, never crosses the end of the Book',()=>{
    expect(previousAyahRef({surah:7,ayah:23})).toEqual({surah:7,ayah:22});
    expect(nextAyahRef({surah:7,ayah:23})).toEqual({surah:7,ayah:24});
    expect(nextAyahRef({surah:1,ayah:7})).toBeNull();
    expect(nextAyahRef({surah:1,ayah:7},true)).toEqual({surah:2,ayah:1});
    expect(nextAyahRef({surah:114,ayah:6},true)).toBeNull();
  });
});

describe('Waqf and short recognition turns',()=>{
  const pages=parseMushafText(readFileSync('public/data/mushaf.txt','utf8'));
  const words=tokenizeReviewPage(pages[149].text,150).ayahGroups[0].map(t=>t.text);
  const a='هل ينظرون إلا أن تأتيهم الملائكة أو يأتي ربك أو يأتي بعض آيات ربك';
  const b='يوم يأتي بعض آيات ربك لا ينفع نفسا إيمانها لم تكن آمنت من قبل أو كسبت في إيمانها خيرا';
  const c='قل انتظروا إنا منتظرون';
  it('resumes 6:158 on the first partial after each stop without guessing',()=>{
    const s=new ReviewStream(words);
    expect(words.length).toBe(37);
    expect(s.hints()).toEqual(expect.arrayContaining(['يوم يأتي بعض','قل انتظروا إنا']));
    const push=(text:string,final=false)=>s.accept({alternatives:[text],isFinal:final});
    expect(push(a,true)).toBe(14);
    expect(push('يوم')).toBe(15);
    expect(push('يوم يأتي بعض آيات ربك لا ينفع نفسا إيمانها')).toBe(23);
    expect(push(b,true)).toBe(33);
    expect(push('خطأ')).toBe(33);
    expect(push('قل')).toBe(34);
    expect(push(c,true)).toBe(37);
  });
  it('distinguishes the two أو يأتي phrases only in a stream of distinct short blocks',()=>{
    const s=new ReviewStream(words);
    const packet=(text:string)=>s.accept({alternatives:[text],isFinal:false});
    expect(packet('هل ينظرون إلا')).toBe(3);
    expect(packet('أن تأتيهم الملائكة')).toBe(6);
    expect(packet('أو يأتي ربك')).toBe(9);
    expect(packet('أو يأتي ربك')).toBe(9);
    expect(packet('أو يأتي بعض')).toBe(12);
    expect(packet('آيات ربك')).toBe(14);
    const revision=new ReviewStream(words.slice(6));
    expect(revision.accept({alternatives:['أو يأتي ربك'],isFinal:false})).toBe(3);
    expect(revision.accept({alternatives:['أو يأتي بعض'],isFinal:false})).toBe(3);
  });
  it('accepts only exact splits, preserving neither stale fragments nor unrelated runs',()=>{
    expect(positions(words.join(' '),[a,'يو','م يأتي'])).toEqual([14,14,16]);
    expect(positions(words.join(' '),[a,'يو','كتاب','م يأتي'])).toEqual([14,14,14,14]);
    expect(positions('ربكۗ يوم يأتي',['ربك','يو','م يأتي'],[1,2,2])).toEqual([1,1,1]);
    expect(endsAtWaqf('وَيَبۡصُۜطُ')).toBe(false);
    expect(endsAtWaqf('رَبِّكَۗ')).toBe(true);
  });
  it('recognizes the first resumed word exactly once at every in-verse stop',()=>{
    let cases=0;
    for (const page of pages) for (const group of tokenizeReviewPage(page.text,page.pageNumber).ayahGroups) {
      const w=group.map(t=>t.text);
      for(let i=0;i<w.length-1;i++) {
        if(!endsAtWaqf(w[i])) continue;
        const s=new ReviewStream(w);
        const first=w.slice(0,i+1).map(normalizeArabic).join(' ');
        const after=normalizeArabic(w[i+1]);
        const before=s.accept({alternatives:[first],isFinal:true});
        s.accept({alternatives:[],isFinal:true});
        const advanced=s.accept({alternatives:[first+' '+after],isFinal:false});
        if(before!==i+1 || advanced!==i+2) throw Error('waqf on page '+page.pageNumber+' '+w[i]);
        cases++;
      }
    }
    expect(cases).toBe(4274);
  },30000);
});

describe('connected recitation after waqf in 6:121',()=>{
  const page=tokenizeReviewPage(parseMushafText(readFileSync('public/data/mushaf.txt','utf8'))[142].text,143);
  const verse=page.ayahGroups[2].map(t=>t.text);
  const first='ولا تأكلوا مما لم يذكر اسم الله عليه وإنه لفسق';
  const middle='وإن الشياطين ليوحون إلى أوليائهم ليجادلوكم';
  const end='وإن أطعتموهم إنكم لمشركون';
  const send=(stream:ReviewStream,text:string,final=true)=>
    stream.accept({alternatives:text ? [text] : [], isFinal:final});

  it('uses the ordinary written form of the upcoming phrase at both pauses',()=>{
    expect(page.verseNumbers[2]).toBe(121);
    const s=new ReviewStream(verse);
    expect(send(s,first)).toBe(10);
    expect(s.hints()[0]).toBe('وإن الشياطين');
    expect(s.hints()).toContain('الشياطين ليوحون');
    expect(dictationHint(verse[15])).toBe('ليجادلوكم');
    expect(send(s,middle)).toBe(16);
    expect(s.hints()[0]).toBe('وإن أطعتموهم');
    expect(send(s,end)).toBe(20);
    expect(s.unconfirmed).toBeNull();
    expect(dictationHint('ذَٰلِكَ')).toBe('ذلك');
    expect(dictationHint('ٱلرَّحۡمَٰنِ')).toBe('الرحمن');
    expect(dictationHint('ٱلصَّلَوٰةَ')).toBe('الصلاة');
  });
  it('handles a connected article, revised results, and word fragments across restarts',()=>{
    for (const phrase of ['وإن شياطين','وإن لشياطين','وإن اشياطين','وإنشياطين','وإنش ياطين','و إنشياطين']) {
      const s=new ReviewStream(verse);
      send(s,first);
      send(s,'');
      expect(send(s,phrase+' ليوحون',false),phrase).toBe(13);
      expect(s.unconfirmed).toBeNull();
    }
    const s=new ReviewStream(verse);
    expect([first,'وإن الشيا','','طين ليوحون'].map(t=>send(s,t,false))).toEqual([10,11,11,13]);
    expect(positions(verse.join(' '),[first,'و','إن','شيا','طين'])).toEqual([10,10,11,11,12]);
    expect(positions(verse.join(' '),[first,'إن','الشياطين'])).toEqual([10,10,12]);
    expect(positions(verse.join(' '),[first,'وين شياطين'])).toEqual([10,12]);
  });
  it('preserves the article rules and rejects a different noun or a noncontiguous prompt',()=>{
    expect(positions(verse.join(' '),[first,'وإن الشيطان','الشياطون','شياطين'])).toEqual([10,11,11,12]);
    expect(positions(verse.slice(10,12).join(' '),['وإن شياطين'],[1,2])).toEqual([1]);
    expect(positions('إِنَّ ٱلشَّمۡسَ',['إن شمس'])).toEqual([2]);
    expect(positions('ذَٰلِكَ ٱلۡكِتَٰبُ',['ذلك لكتاب'])).toEqual([2]);
    expect(positions('إِنَّ ٱلۡحَمۡدُ',['إن حمد'])).toEqual([1]);
    expect(positions('إِنَّۗ ٱلشَّمۡسَ',['إن شمس'])).toEqual([1]);
  });
  it('does not count a missing lead or use the second وإن to verify the first',()=>{
    const s=new ReviewStream(verse);
    expect([first,'الشياطين','','ليوحون','إلى أوليائهم ليجادلوكم',end].map(t=>send(s,t))).toEqual([10,10,10,13,16,20]);
    expect(s.unconfirmed).toBe(10);
    send(s,'وإن أطعتموهم');
    expect(s.unconfirmed).toBe(10);
    send(s,'وإن');
    expect(s.unconfirmed).toBe(10);
    send(s,'');
    send(s,'الشياطين');
    expect(s.unconfirmed).toBeNull();
    const whole=new ReviewStream(verse);
    send(whole,first);
    expect(send(whole,'الشياطين ليوحون إلى أوليائهم ليجادلوكم '+end)).toBe(20);
    expect(whole.unconfirmed).toBe(10);
    send(whole,'وإن شياطين');
    expect(whole.unconfirmed).toBeNull();
  });
  it('does not mistake the preceding phrase for the next one',()=>{
    const s=new ReviewStream(['أَلَا','بِذِكۡرِ','ٱللَّهِۗ','أَلَا','بِذِكۡرِ','ٱللَّهِ']);
    expect(send(s,'ألا بذكر الله')).toBe(3);
    send(s,'');
    expect(send(s,'ألا بذكر الله')).toBe(3);
    expect(s.unconfirmed).toBeNull();
  });
});
