import {describe,it,expect} from 'vitest';
import {parsePageRange,readingBounds,readingProgress,nextReadingPage,pageScope,isGhareebSession,sessionUrl,wordInScope} from './ghareebSessionSafety';
import {restoreQuizHistory,quizAnswerMatches,nextUnseenQuizIndices} from './ghareebQuizCheckpoint';
describe('ghareeb session isolation and scope',()=>{
  it('validates page input and clamps corrupt legacy positions',()=>{
    expect(parsePageRange('25','30')).toEqual({start:25,end:30});
    for(const [a,b] of [['0',''],['605',''],['1.5','10'],['25','24'],['x','5'],['5','605']])expect(parsePageRange(a,b)).toBeNull();
    expect(readingProgress({startPage:25,endPage:30,currentPage:27},null,604)).toEqual({currentPage:27,currentWordIndex:-1});
    expect(readingProgress({startPage:25,endPage:30,currentPage:27},{currentPage:99,currentWordIndex:3},604)).toEqual({currentPage:30,currentWordIndex:-1});
    expect(readingProgress(undefined,{currentPage:12,currentWordIndex:3},604)).toEqual({currentPage:12,currentWordIndex:3});
  });
  it('stops at the actual session end and never jumps to unrelated global range',()=>{
    const b=readingBounds({startPage:20,endPage:22});
    expect(nextReadingPage(21,[20,21,22],false,b)).toBe(22);
    expect(nextReadingPage(22,[20,21,22],true,b)).toBeNull();
    expect(nextReadingPage(21,[10,11],true,b)).toBeNull();
    expect(nextReadingPage(21,null,false,b)).toBeNull();
  });
  it('all ghareeb types link to the correct portal; keeps short surahs sharing pages',()=>{
    for(const type of ['ghareeb','ghareeb-read','ghareeb-review','ghareeb-meaning-quiz'] as const){expect(isGhareebSession(type)).toBe(true);expect(sessionUrl({id:'test',type})).toContain('/mushaf?sessionId=test');}
    expect(sessionUrl({id:'test',type:'ghareeb-review'})).toContain('&srs=1');
    expect(sessionUrl({id:'test',type:'ghareeb-meaning-quiz'})).toContain('&meaningQuiz=1');
    expect(pageScope('surah',112,112)).toEqual([604]);
    expect(pageScope('juz',30,30)?.at(-1)).toBe(604);
    expect(pageScope('hizb',60,60)?.at(-1)).toBe(604);
    expect(wordInScope({type:'surah',from:112,to:112},113,1)).toBe(false);
    expect(wordInScope({type:'hizb',from:1,to:1},2,75)).toBe(false);
    expect(wordInScope({type:'hizb',from:2,to:2},2,75)).toBe(true);
  });
  it('restores random quiz history by identity, even with changed dictionary order',()=>{
    const x=restoreQuizHistory(['c','a','b'],{historyKeys:['b','c','a'],histPos:1,correct:2,wrong:1,solvedPositions:[0,1]});
    expect(x.history).toEqual([2,0,1]);expect(x.histPos).toBe(1);expect(x.solvedPositions).toEqual([0,1]);expect(x.correct).toBe(2);
    expect(nextUnseenQuizIndices(5,[1,3,1])).toEqual([0,2,4]);
    expect(quizAnswerMatches('wrong-position',new Set(['right-position']),'ريب',new Set(['ريب']))).toBe(false);
    expect(quizAnswerMatches('right-position',new Set(['right-position']),'ريب',new Set(['ريب']))).toBe(true);
  });
});
