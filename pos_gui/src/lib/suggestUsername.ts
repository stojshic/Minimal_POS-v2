import { foldSerbian } from "@/lib/foldSerbian";

/** First letter of the name + full last name, in plain lowercase Latin:
 * "Славко Стојшић" → "sstojsic". A number is added if that is already taken. */
export function suggestUsername(fullName: string, taken: string[]): string {
  const [first = "", ...last] = fullName
    .trim()
    .split(/\s+/)
    .map((word) => foldSerbian(word).replace(/[^a-z0-9]/g, ""));
  const base = last.length ? first.charAt(0) + last.join("") : first;
  if (!base) return "";

  const used = new Set(taken.map((name) => name.toLowerCase()));
  let candidate = base;
  for (let n = 2; used.has(candidate); n++) candidate = `${base}${n}`;
  return candidate;
}
