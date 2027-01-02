// Some mushaf editions put combining signs on an invisible joiner. Give
// that mark its own visible joining stroke in the Hafs face. Never change
// the stored page text, the ayah markers or the keys used to hide a word.
export function reviewGlyphs(token: string): string {
  return token.replace(/\u200d(?=[\u0654\u0655\u06e7\u06e8])/gu, '\u0640');
}

// Only a sign at the end of a word is a possible speech boundary. A small
// high seen inside e.g. وَيَبۡصُۜطُ is not a pause.
export function endsAtWaqf(word: string | undefined): boolean {
  return !!word && /[ۖۗۘۙۚۛۜ][\p{M}]*$/u.test(word);
}

// Common Arabic dictation forms for Android hints, never used to award a
// correct word. Comparisons are still made against the original mushaf.
export function dictationHint(token: string): string {
  return token
    .replace(/يۡ[\u200d\u0640]\u0654(?=[\u064b\u0657\u06d7ا])/gu, 'يئ')
    .replace(/[\u200d\u0640]\u0654(?=\u0650)/gu, 'ئ')
    .replace(/[\u200d\u0640]\u0654(?=\u064f)/gu, 'ؤ')
    .replace(/[\u200d\u0640]\u0654/gu, 'أ')
    .replace(/ٱلّ(?=َيۡل)/gu, 'الل')
    .replace(/ٱ/gu, 'ا')
    // A small alif above waw in الصلاة represents an alif, while وَٰ
    // in السماوات is an ordinary waw followed by the long vowel.
    .replace(/وٰ(?=ة)/gu, 'ا')
    .replace(/وٰا/gu, 'ا')
    .replace(/ىٰ/gu, 'ى')
    .replace(/[\u064b-\u065f\u06d6-\u06ed\u200d\u0640]/gu, '')
    // Preserve conventional spellings before expanding the remaining
    // long vowels. Otherwise الشياطين and ليجادلوكم lose their alifs in
    // the very phrases being sent to the speech recognizer.
    .replace(/هٰ(?=ذ|ؤل|تن|نا)/gu, 'ه')
    .replace(/ذٰ(?=ل)/gu, 'ذ')
    .replace(/لٰ(?=كن|ئك)/gu, 'ل')
    .replace(/إلٰه/gu, 'إله')
    .replace(/رحمٰن/gu, 'رحمن')
    .replace(/ٰ/gu, 'ا')
    .replace(/ءا/gu, 'آ');
}
