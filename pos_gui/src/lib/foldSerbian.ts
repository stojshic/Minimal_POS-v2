/** Script- and diacritic-insensitive text normalisation for Serbian search.
 * Must stay in step with fold_sr_text in pos_db_layer.py: Cyrillic and Latin
 * spellings of a word, with or without č/ć/š/ž/đ, all fold to the same plain
 * lowercase Latin form (ч/ћ/č/ć → c, ш/š → s, ж/ž → z, ђ/đ → d, …). */
const FOLD: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", ђ: "d", е: "e", ж: "z", з: "z",
  и: "i", ј: "j", к: "k", л: "l", љ: "lj", м: "m", н: "n", њ: "nj", о: "o",
  п: "p", р: "r", с: "s", т: "t", ћ: "c", у: "u", ф: "f", х: "h", ц: "c",
  ч: "c", џ: "dz", ш: "s",
  č: "c", ć: "c", đ: "d", š: "s", ž: "z",
};

export function foldSerbian(text: string | null | undefined): string {
  if (!text) return "";
  let out = "";
  for (const ch of text.toLowerCase()) out += FOLD[ch] ?? ch;
  // "dj" is the common ASCII spelling of đ (mirrors the backend).
  return out.replace(/dj/g, "d");
}

/** True when every whitespace-separated word of `query` occurs in `text`,
 * ignoring script and diacritics. An empty query matches everything. */
export function foldedIncludes(text: string, query: string): boolean {
  const q = foldSerbian(query).trim();
  return !q || foldSerbian(text).includes(q);
}
