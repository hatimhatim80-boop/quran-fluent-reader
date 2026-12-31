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
