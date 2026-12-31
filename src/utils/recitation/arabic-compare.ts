// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
const DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const TATWEEL_REGEX = /\u0640/g;

export function stripDiacritics(s: string): string {
  return s.replace(DIACRITICS_REGEX, '').replace(TATWEEL_REGEX, '');
}

export function normalizeArabic(s: string, opts: { keepDiacritics?: boolean } = {}): string {
  let out = (s || '').trim();
  out = out.replace(/\s+/g, ' ');
  if (!opts.keepDiacritics) out = stripDiacritics(out);
  // Letter normalization (only when diacritics already removed, otherwise keep variants).
  if (!opts.keepDiacritics) {
    out = out
      .replace(/[إأآٱا]/g, 'ا')
      // Uthmani standalone hamza ("ءايات" → "ايات", "سماء" → "سما").
      .replace(/\u0621\u0627/g, '\u0627')
      .replace(/\u0621/g, '')
      .replace(/ى/g, 'ي')
      .replace(/ؤ/g, 'و')
      .replace(/ئ/g, 'ي')
      .replace(/ة/g, 'ه');
  }
  return out;
}

/**
 * Strict Quran-word normalization tailored for matching ASR output against the
 * Uthmanic script. More aggressive than `normalizeArabic` (drops tatweel,
 * unifies hamzas, ya/alef-maqsura, ta-marbuta → ha, removes punctuation).
 */
// All Unicode punctuation + symbols we want to ignore during matching.
// Covers ASCII punctuation, Arabic punctuation (،؛؟…), brackets/quotes,
// dashes (–—ـ), slashes, pipes, ellipsis, etc. Letters & whitespace stay.
const PUNCT_REGEX = /[\p{P}\p{S}_\u0640]/gu;

export function stripAllPunctuation(input: string): string {
  return (input || '').replace(PUNCT_REGEX, '');
}

export function normalizeArabicForQuranMatch(input: string): string {
  if (!input) return '';
  return input
    // Convert superscript / dagger alef to a regular alef BEFORE stripping marks,
    // so words like سَمَٰوَٰت / تَفَٰوُت / بِمَصَٰبِيح / جَعَلْنَٰهَا / شَيَٰطِين
    // / تَبَٰرَكَ / ٱلْحَيَوٰة normalize to سماوات / تفاوت / بمصابيح / جعلناها /
    // شياطين / تبارك / الحياه — matching what teachers actually type.
    .replace(/\u0670/g, 'ا') // U+06E1 is sukun in this mushaf, not an alif.
    .replace(/[\u064B-\u065F\u06D6-\u06ED]/g, '') // tashkeel + remaining Quranic marks
    .replace(/[\u0640]/g, '') // tatweel
    .replace(/[ٱإأآا]/g, 'ا')
    // Uthmani standalone hamza ("ءَايَٰتُ" → "ايات", "سماء" → "سما").
    .replace(/\u0621\u0627/g, '\u0627')
    .replace(/\u0621/g, '')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(PUNCT_REGEX, '') // strip Arabic + Latin punctuation/symbols
    .replace(/[^\u0600-\u06FF\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Keep orthographic tolerance without accepting a different Quran word
// merely because one consonant is different (e.g. عليما and عظيما).
export function isQuranWordCorrect(expected: string, heard: string) {
  const e = normalizeArabicForQuranMatch(expected);
  const h = normalizeArabicForQuranMatch(heard);
  if (!e || !h) return false;
  return e === h || normalizeArabic(expected) === normalizeArabic(heard);
}

