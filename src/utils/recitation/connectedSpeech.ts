import { normalizeArabic } from './quranHelpers';
import { dictationHint, endsAtWaqf } from '../reviewText';
import { matchesRasmVariant } from './orthography-variants';

/** Forms the recognizer may send for a word in connected recitation. Never
 * remove a hamzat al-qat', change the text in the mushaf or allow a general
 * fuzzy match. A sun letter has to be marked as doubled in the source. */
export function joinedForms(raw: string): string[] {
  if (!raw.startsWith('ٱ')) return [];
  const spellings = new Set([normalizeArabic(raw), normalizeArabic(dictationHint(raw))]);
  const sun = /^ٱل[تثدذرزسشصضطظلن]\p{M}*ّ/u.test(raw);
  const variants = new Set<string>();
  for (const w of spellings) {
    if (!matchesRasmVariant(raw,w)) continue;
    // In a moon-letter word retain the audible lam. Very short fragments
    // such as "ل" or "له" are insufficient evidence of the following word.
    if (w.length >= 5) variants.add(w.slice(1));
    if (sun && w.startsWith('ال') && w.length >= 5) {
      const stem = w.slice(2);
      variants.add(stem);
      variants.add('ا' + stem);
      variants.add(stem[0] + stem);
    }
  }
  return [...variants];
}

export function exactSpellings(word: string) {
  const canon = normalizeArabic(word);
  const text = normalizeArabic(dictationHint(word));
  return text && text !== canon && matchesRasmVariant(word,text) ? [canon,text] : [canon];
}

/** An omitted conjunction on a short function word is ambiguous. Do not
 * recognize إن alone as وإن, or accept a different conjunction. Only use
 * this at a marked stop and together with the expected following word. */
export function clippedLead(raw: string, value: string) {
  const word = normalizeArabic(raw);
  if (!/^[وف](?:ان|ما|لا|من|لم|لن|هل|اذ|اذا|قد|لو|هو|هي|هم)$/u.test(word)) return false;
  return word.slice(1) === value || (word === 'وان' && value === 'وين');
}

// Arguments are adjacent words within ONE contiguous prompt run. The two
// counts refer to expected words and incoming ASR tokens respectively.
export function matchConnected(
  previous: string | undefined, word: string, next: string | undefined,
  token: string, following: string | undefined,
): [number,number] | null {
  if (previous && !endsAtWaqf(previous) && word.startsWith('ٱ')) {
    const forms = joinedForms(word);
    if (forms.includes(token)) return [1,1];
    // An interim first "وإن" may later be revised to "وإنشياطين".
    // Its already verified prefix must not consume a second blank.
    for (const p of exactSpellings(previous)) {
      if (token.startsWith(p) && [...forms,...exactSpellings(word)].includes(token.slice(p.length))) return [1,1];
    }
    if (following && forms.includes(token+following)) return [1,2];
  }
  if (!next || endsAtWaqf(word)) return null;
  if (previous && endsAtWaqf(previous) && clippedLead(word,token) &&
      following && following.length >= 4 &&
      (matchesRasmVariant(next,following) || joinedForms(next).includes(following))) {
    return [2,2];
  }
  if (!next.startsWith('ٱ')) return null;
  const lead = exactSpellings(word);
  const linked = joinedForms(next);
  // Handle wrong word boundaries on either side of the silent alif:
  // وإنشياطين, وإنش ياطين or و إنشياطين. Require all letters in order.
  for (const left of lead) {
    for (const right of linked) {
      if (token === left + right) return [2,1];
      if (following && token !== left && token+following === left+right) return [2,2];
    }
  }
  return null;
}
