// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
// Study Noor — pure muqatta'at (الحروف المقطعة) matching.
// Extracted from useRecitationEngine so it can be unit-tested without React
// Native / expo-speech-recognition in scope. No side effects.

// ============================================================================
// Muqatta'at letter-name table
// Every cluster maps to its ordered letter-name components as normalized
// Arabic tokens. Kept co-located with the hook because it's tightly coupled
// with the token-consumption strategy below.
// ============================================================================
export const MUQATTAAT_LETTER_NAMES: Record<string, string[]> = {
  "الم":    ["الف", "لام", "ميم"],
  "المص":   ["الف", "لام", "ميم", "صاد"],
  "الر":    ["الف", "لام", "را"],
  "المر":   ["الف", "لام", "ميم", "را"],
  "كهيعص":  ["كاف", "ها", "يا", "عين", "صاد"],
  "طه":     ["طا", "ها"],
  "طسم":    ["طا", "سين", "ميم"],
  "طس":     ["طا", "سين"],
  "يس":     ["يا", "سين"],
  "حم":     ["حا", "ميم"],
  "عسق":    ["عين", "سين", "قاف"],
  "ص":      ["صاد"],
  "ق":      ["قاف"],
  "ن":      ["نون"],
};

// Tolerant per-letter-name matcher. Handles the common Arabic ASR variations:
//   - dropped hamza/ta-marbuta suffix ("طاء" ↔ "طا", "راء" ↔ "را", "هاء" ↔ "ها")
//   - substring/prefix relations ("ألف" ↔ "الف") — normalization already
//     collapses hamza/alef variants so these compare equal here.
export function letterNameLoose(spoken: string, expected: string): boolean {
  if (!spoken || !expected) return false;
  if (spoken === expected) return true;
  // Only the trailing hamza is optional ("راء" ↔ "را", "هاء" ↔ "ها").
  // Never strip a trailing alef — that would turn "را" into "ر".
  const s = spoken.replace(/ء+$/g, "");
  const e = expected.replace(/ء+$/g, "");
  if (s === e && s.length >= 2) return true;
  return false;
}

// Could `acc` still grow into `name`? ("ا" → "الف", "را" → "راء")
function couldBecome(acc: string, name: string): boolean {
  if (!acc) return true;
  if (name.startsWith(acc)) return true;
  // "را" is a complete rendering of "را"; "راء" adds a hamza the table omits.
  if (letterNameLoose(acc, name)) return true;
  return false;
}

export type MuqattaatMatch =
  | { status: "matched"; consumed: number }
  | { status: "partial" }
  | { status: "fail" };

// Try to read the muqatta'at cluster out of `tokens`.
//
// THE BUG THIS REPLACES: the old version demanded that a SINGLE speech result
// carry every letter name at once. Real recognizers stream them one at a time
// ("ألف" → "ألف لام" → "ألف لام ميم" ...), and the hook's token cursor hands
// the loop only the NEW token each time, so the cluster never saw more than
// one letter name and always failed. We now report `partial` so the caller can
// buffer the letters across results until the cluster completes.
export function matchMuqattaat(
  tokens: string[],
  expectedNormCluster: string
): MuqattaatMatch {
  const names = MUQATTAAT_LETTER_NAMES[expectedNormCluster];
  if (!names || names.length === 0) return { status: "fail" };
  if (tokens.length === 0) return { status: "partial" };

  // Joined single token, e.g. "ألفلامميم" — names appear in order inside it.
  if (tokens.length >= 1) {
    const first = tokens[0];
    let j = 0;
    let all = true;
    for (const name of names) {
      const idx = first.indexOf(name, j);
      if (idx < 0) {
        all = false;
        break;
      }
      j = idx + name.length;
    }
    if (all) return { status: "matched", consumed: 1 };
  }

  // Streaming walk: accumulate consecutive tokens and peel letter names off
  // the front. Handles 1 token per name, over-tokenized names, and names that
  // arrive glued together.
  let ni = 0;
  let acc = "";
  let i = 0;
  while (ni < names.length) {
    if (i >= tokens.length) {
      // Ran out of input but everything so far lines up → wait for more.
      return { status: "partial" };
    }
    acc += tokens[i];
    i += 1;
    let progressed = true;
    while (ni < names.length && acc.length > 0 && progressed) {
      progressed = false;
      if (letterNameLoose(acc, names[ni])) {
        acc = "";
        ni += 1;
        progressed = true;
      } else if (acc.startsWith(names[ni])) {
        acc = acc.slice(names[ni].length);
        ni += 1;
        progressed = true;
      } else if (acc.length === 1 && names[ni][0] === acc) {
        // Recognizer dropped the long vowel / hamza of the letter name and
        // returned the bare letter ("ح" for "حا"/"حاء"). Every letter name
        // in the muqatta'at table starts with a DIFFERENT letter, so a bare
        // letter is unambiguous here. Muqatta'at-only: never applied to
        // ordinary Quran words.
        acc = "";
        ni += 1;
        progressed = true;
      }
    }
    if (ni < names.length && acc.length > 0 && !couldBecome(acc, names[ni])) {
      return { status: "fail" };
    }
  }
  if (acc.length > 0) return { status: "fail" };
  return { status: "matched", consumed: i };
}

