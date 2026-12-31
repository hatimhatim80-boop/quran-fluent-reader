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
