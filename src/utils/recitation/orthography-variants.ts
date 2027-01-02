// Adapted for Quran Fluent from Your Code Hub, frontend/src/utils,
// revision faa0faf9a0cfa3c9053869e27351c17a587c6a35. Android and browser share this alignment code.
/**
 * Uthmani vs modern spelling of the assimilated definite article before a
 * word that itself starts with lam.
 *
 * Uthmani writes ONE lam carrying shadda after alef-wasla ("وَبِٱلَّيْلِ" →
 * normalized "وباليل"), while recognizers return the modern two-lam spelling
 * ("وبالليل"). Both are the same pronounced word, but the normalized strings
 * differ by one letter, so the correct word was always rejected — and the
 * whole rest of the ayah stalled behind it.
 *
 * Rule (general, no word list): ONLY when the printed word contains
 * alef-wasla + lam + shadda, retry the existing single-word matcher with the
 * heard "الل" collapsed to "ال". The acceptance rule itself is unchanged.
 */
import { isQuranWordCorrect } from "./arabic-compare";
import { normalizeArabic } from "./quranHelpers";

const ASSIMILATED_LAM = /\u0671\u0644[\u064B-\u0650\u0652]*\u0651/;

export function hasAssimilatedLam(expectedRaw: string): boolean {
  return ASSIMILATED_LAM.test(expectedRaw || "");
}

export function matchesAssimilatedLamVariant(expectedRaw: string, heard: string): boolean {
  if (!hasAssimilatedLam(expectedRaw) || !heard || !heard.includes("الل")) return false;
  return isQuranWordCorrect(expectedRaw, heard.replace("الل", "ال"));
}

/**
 * Uthmani writes a final hamza + alef ("رَءَا", "وَرَءَا") where modern
 * spelling writes hamza + alef maqsura ("رأى" → normalized "راي"). Only when
 * the printed word ENDS with hamza+alef, retry the single-word matcher with
 * the heard trailing "اي" collapsed to "ا". Acceptance rule unchanged.
 */
const FINAL_HAMZA_ALEF = /\u0621[\u064B-\u0652]*\u0627[\u064B-\u0652\u06D6-\u06ED]*$/;
export function matchesFinalHamzaAlefVariant(expectedRaw: string, heard: string): boolean {
  if (!FINAL_HAMZA_ALEF.test(expectedRaw || "") || !heard) return false;
  const h = normalizeArabic(heard);
  if (!h.endsWith("اي")) return false;
  return isQuranWordCorrect(expectedRaw, h.slice(0, -1));
}

/**
 * General Uthmani-rasm ↔ modern-spelling matcher (no word list).
 *
 * Builds, from the printed Uthmani word itself, the set of modern spellings
 * that write the SAME letters, then requires the heard token to be one of
 * them exactly (full match, nothing extra, nothing missing):
 *  - hamza with no seat (ء, tatweel+hamza ـٔ) → optional seat ا/و/ي
 *  - letter + dagger alef (مٰ) → optional ا;  وٰ / ىٰ → ا (صلوٰة → صلاة)
 *  - small waw/ya (ۥ ۦ) → optional
 *  - word-initial sukun (after at most one prefix letter) → optional
 *    hamzat-wasl alef (فَسْـَٔلُوهُمْ → فاسألوهم, لْـَٔيْكَةِ → الأيكة)
 *  - ٱلّ (assimilated lam) → one or two lams
 *  - alef with the small "not pronounced" circle (ا۟) → optional
 * Every other letter must be present as printed. No edit distance.
 */
const MARK = /[\u064B-\u065F\u0670\u06D6-\u06E4\u06E7-\u06ED]/;
export function rasmPattern(expectedRaw: string): RegExp | null {
  // Match a supported hamza carrier but never a literal invisible joiner.
  const src = (expectedRaw || "").trim().replace(/\u200d/g, "\u0640");
  if (!src || /\s/.test(src)) return null;
  const clusters: { b: string; m: string }[] = [];
  for (const ch of src) {
    if (MARK.test(ch) && clusters.length) clusters[clusters.length - 1].m += ch;
    else clusters.push({ b: ch, m: "" });
  }
  let out = "";
  let prevBase = "";
  clusters.forEach(({ b, m }, ci) => {
    const dagger = m.includes("\u0670");
    const sukun = m.includes("\u0652");
    if (sukun && (ci === 0 || (ci === 1 && "وفبلك".includes(prevBase)))) out += "ا?";
    const last = ci === clusters.length - 1;
    if (m.includes("\u06DF") && b !== "ا" && /[\u0621-\u064A]/.test(b)) {
      out += `${b === "ى" ? "ي" : b}?`; // letter marked "not pronounced" (ي۟)
    } else if (ci >= 2 && (b === "أ" || b === "إ")) {
      out += "[اوي]?"; // mid-word hamza seat (مَلَإِ → ملئه)
    } else if (b === "و" && last && !dagger) {
      out += "وا?"; // جَآءُو → جاءوا
    } else if (b === "ى" && !dagger && m.includes("\u0650")) {
      out += "يي?"; // يُحْىِ → يحيي
    } else if (b === "\u0640") {
      if (/[\u0654\u0655]/.test(m)) out += "[اوي]?";
      if (dagger) out += "ا?";
    } else if (b === "\u0621") out += "[اوي]?";
    else if (b === "\u06E5") out += "و?";
    else if (b === "\u06E6") out += "ي?";
    else if (b === "\u0671") out += "ا";
    else if (b === "ا" && ci === clusters.length - 1 && (prevBase === "\u0621" || (prevBase === "\u0640" && /[\u0654\u0655]/.test(clusters[ci - 1].m))))
      out += "(?:ا|اي|ي)"; // رَءَا / وَنَـَٔا → modern رأى / ونأى
    else if (b === "ا" && last && ci >= 2 && !/[\u064B-\u0652]/.test(clusters[ci - 1].m.replace(/\u064E/g, "")))
      out += "[اي]"; // طَغَا → modern طغى (final alef written as alef maqsura)
    else if ("اأإآ".includes(b)) out += m.includes("\u06DF") ? "ا?" : "ا";
    else if (b === "ى") out += dagger ? "[اي]" : "[يا]";
    else if ((b === "و" || b === "ي") && dagger) out += `[${b}ا]`;
    else if (b === "ة") out += "[هت]";
    else if (b === "ئ") out += "[يا]?";
    else if (b === "ؤ") out += "[وا]?";
    else if (/[\u0621-\u064A]/.test(b)) {
      out += b;
      if (b === "ل" && m.includes("\u0651") && prevBase === "\u0671") out += "ل?";
      if (dagger) out += "ا?";
    }
    prevBase = b;
  });
  if (out.replace(/\[[^\]]*\]\??|.\?/g, "").length < 1) return null;
  return new RegExp(`^${out}$`);
}

/**
 * «مِمَّ» (الطارق 86:5) — assimilated مِنْ + مَا written with a geminated
 * meem. Recognizers commonly return the dissimilated/modern forms "مما" or
 * the two-token "من ما" (joined here as "منما"). Accept exactly those two
 * surface forms, ONLY when the printed word is the geminated-meem word
 * itself (raw shape: م … مّ). A full-Quran scan shows «مِمَّ» is the ONLY
 * word with that raw shape, so no other word gains any tolerance from this
 * rule. Everything else ("ممن", "هم", …) stays rejected.
 */
const GEMINATE_MIM_RAW = /^م[ً-ْ]*مّ[ً-ْ]*$/;
export function matchesGeminateMimVariant(expectedRaw: string, heard: string): boolean {
  if (!GEMINATE_MIM_RAW.test((expectedRaw || "").trim())) return false;
  const h = normalizeArabic(heard).replace(/\s+/g, "");
  return h === "مم" || h === "مما" || h === "منما";
}

// Cumulative alternatives repeatedly test the same expected words.
const patterns = new Map<string, RegExp | null>();

export function matchesRasmVariant(expectedRaw: string, heard: string): boolean {
  if (!heard) return false;
  const h = normalizeArabic(heard).replace(/\s+/g, "");
  if (h.length < 2) return false;
  if (h === normalizeArabic(expectedRaw).replace(/\s+/g, "")) return true;
  if (!patterns.has(expectedRaw)) {
    if (patterns.size >= 256) patterns.clear();
    patterns.set(expectedRaw, rasmPattern(expectedRaw));
  }
  const re = patterns.get(expectedRaw);
  return !!re && re.test(h);
}

