// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
export function normalizeArabic(value: string): string {
  return value
    // A joining mark inside أفـٔدة / يسـٔلونك isn't whitespace.
    .replace(/[\u200d\u0640]\u0654(?=\u0650)/gu, "ئ")
    .replace(/\u200d/gu, "")
    .normalize("NFKC")
    // Superscript alif → regular alif BEFORE we strip other diacritics
    .replace(/\u0670/g, "\u0627")
    // Small high/low Quranic letters that are read as full letters
    .replace(/[\u06E5]/g, "\u0648") // SMALL WAW → و
    .replace(/[\u06E6]/g, "\u064A") // SMALL YEH → ي
    // Now strip remaining tashkeel + Quranic annotation marks
    .replace(/[\u064B-\u065F\u06D6-\u06ED]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    // Uthmani standalone hamza: "ءَايَٰتُ" is read "آيات" and recognizers
    // always return "آيات"/"ايات". Collapse "ءا" → "ا" first, then drop any
    // remaining standalone hamza ("سماء" → "سما"). Applied to BOTH sides of
    // every comparison, so it never makes two different words equal beyond
    // hamza spelling.
    .replace(/\u0621\u0627/g, "\u0627")
    .replace(/\u0621/g, "")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[ـ]/g, "")
    .replace(/[\p{P}\p{N}\p{S}]/gu, " ")
    .replace(/[^\u0600-\u06FF\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * True when a raw Uthmani token is an actually-recited word.
 *
 * The mushaf text contains standalone pause/annotation glyphs (ۖ ۗ ۚ ۛ ۙ ۘ ۜ
 * ۞ ۩ …) as separate whitespace-delimited tokens — 4579 of them across the
 * whole Quran. They are printed but never pronounced, so they must never be
 * treated as a word the engine waits for.
 */
export function isSpokenToken(token: string): boolean {
  return normalizeArabic(token).length > 0;
}

