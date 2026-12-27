import { computeDistributedBlanksDetailed, isActualWord, TokenInfo } from '@/utils/distributedBlanking';

export interface TahfeezSrsWordBlankingSettings {
  hiddenWordsCount: number;
  hiddenWordsMode: 'fixed-count' | 'percentage';
  hiddenWordsPercentage: number;
  wordBlankPosition: 'start' | 'middle' | 'end' | 'mixed';
  distributionSeed: number;
}

export function getHiddenWordCountForAyah(
  ayahGroup: TokenInfo[],
  settings: TahfeezSrsWordBlankingSettings,
): number {
  const actualWordCount = ayahGroup.filter((token) => isActualWord(token.text)).length;
  if (actualWordCount === 0) return 0;

  if (settings.hiddenWordsMode === 'percentage') {
    const percentage = Math.max(0, Math.min(100, settings.hiddenWordsPercentage));
    return Math.min(actualWordCount, Math.max(1, Math.round((percentage / 100) * actualWordCount)));
  }

  return Math.min(actualWordCount, Math.max(1, Math.floor(settings.hiddenWordsCount)));
}

export function getHiddenWordTokensForAyah(
  ayahGroup: TokenInfo[],
  settings: TahfeezSrsWordBlankingSettings,
): TokenInfo[] {
  const hiddenWordCount = getHiddenWordCountForAyah(ayahGroup, settings);
  if (hiddenWordCount === 0) return [];

  const result = computeDistributedBlanksDetailed({
    reviewMode: 'word',
    distributionMode: 'sequential',
    hiddenAyatCount: 0,
    hiddenWordsCount: hiddenWordCount,
    hiddenWordsMode: 'fixed-count',
    hiddenWordsPercentage: 100,
    percentageScope: 'per-ayah',
    wordSequenceMode: 'same-ayah-only',
    wordBlankPosition: settings.wordBlankPosition,
    seed: Number.isFinite(settings.distributionSeed) ? settings.distributionSeed : 1,
    ayahGroups: [ayahGroup],
    allWordTokens: ayahGroup,
  });

  return ayahGroup.filter((token) => result.keys.has(token.key) && isActualWord(token.text));
}
