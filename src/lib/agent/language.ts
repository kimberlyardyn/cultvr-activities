/**
 * Which language the student is writing in, so the coach answers in it.
 * The prompt already says to switch when the student writes a full sentence
 * in another language, but in testing a student who wrote only in Spanish
 * still got English replies. This check is simple and deterministic: common
 * function words for Latin-script languages, the writing system for others.
 */

// Articles that also show up in English place and school names ("Los Angeles",
// "La Jolla", "De Anza", "Des Moines") are left out so they don't count.
const COMMON_WORDS: Record<string, string[]> = {
  English: [
    "the", "and", "is", "are", "am", "i", "i'm", "im", "i've", "my", "to", "of", "in", "it", "it's", "you",
    "your", "for", "with", "this", "that", "what", "how", "can", "do", "don't", "want", "have", "about",
    "be", "was", "were", "been", "on", "me", "we", "our", "they", "he", "she", "like", "just", "so", "but",
    "yeah", "yes", "no", "not", "pls", "please", "thanks", "a", "an", "at", "from", "if", "or", "will",
    "would", "get", "got", "need", "help", "really", "also", "there",
  ],
  Spanish: [
    "y", "es", "son", "estoy", "que", "en", "un", "una", "mi", "mis", "me", "yo", "con", "por", "para",
    "pero", "como", "muy", "más", "también", "tambien", "tengo", "quiero", "hago", "soy", "vivo",
    "estudio", "gracias", "sí", "esto", "eso", "esta", "este", "puedes", "porfa", "ayuda", "hola", "ya",
    "lo", "le", "al", "su", "nos", "qué", "cómo", "hay", "pues", "bueno", "ahorita", "creo", "guarda",
  ],
  French: [
    "et", "est", "je", "suis", "j'ai", "mon", "ma", "mes", "un", "une", "avec", "pour", "mais", "très",
    "aussi", "voudrais", "veux", "merci", "oui", "c'est", "dans", "sur", "pas", "ne", "nous", "vous",
    "bonjour", "qui", "que", "au", "aux", "ça", "fais",
  ],
  Portuguese: [
    "é", "eu", "sou", "estou", "meu", "minha", "em", "na", "uma", "com", "para", "mas", "muito",
    "também", "tenho", "quero", "obrigado", "obrigada", "sim", "não", "você", "isso", "olá", "oi", "faço",
    "moro", "estudo", "ajuda",
  ],
};

const SCRIPTS: Array<[string, RegExp]> = [
  ["Korean", /\p{Script=Hangul}/u],
  ["Japanese", /[\p{Script=Hiragana}\p{Script=Katakana}]/u],
  ["Chinese", /\p{Script=Han}/u],
  ["Russian", /\p{Script=Cyrillic}/u],
  ["Arabic", /\p{Script=Arabic}/u],
  ["Hindi", /\p{Script=Devanagari}/u],
  ["Vietnamese", /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/iu],
];

/**
 * The language of one message, or null when it's too short to tell (a word
 * or two, "ok", a name). A greeting alone isn't enough.
 */
export function messageLanguage(text: string): string | null {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  if (!letters.length) return null;
  for (const [language, pattern] of SCRIPTS) {
    const count = letters.filter((c) => pattern.test(c)).length;
    // Vietnamese uses Latin letters with marks: a few marked letters is enough.
    const enough = language === "Vietnamese" ? count >= 3 : count >= 4 && count >= letters.length / 2;
    if (enough) return language;
  }
  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length < 4) return null;
  let best: string | null = null;
  let bestCount = 0;
  let english = 0;
  for (const [language, list] of Object.entries(COMMON_WORDS)) {
    const set = new Set(list);
    const count = words.filter((w) => set.has(w)).length;
    if (language === "English") english = count;
    else if (count > bestCount) {
      best = language;
      bestCount = count;
    }
  }
  if (best && bestCount >= 2 && bestCount > english) return best;
  if (english >= 2 && english >= bestCount) return "English";
  return null;
}

/** The language of the student's latest message that clearly has one. */
export function studentLanguage(texts: string[]): string | null {
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const language = messageLanguage(texts[i]);
    if (language) return language;
  }
  return null;
}
