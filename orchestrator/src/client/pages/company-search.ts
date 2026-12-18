const latin: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

// Search is derived exclusively from the saved spelling, independent of grouping rules.
function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim();
}
function fold(value: string) {
  return value
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replace(/[а-яё]/g, (c) => latin[c]);
}
// Alternate Latin spellings share a second key. Preserve the original for partial matches.
function phonetic(text: string) {
  return text
    .replace(/shch|sch/g, "shch")
    .replaceAll("kh", "h")
    .replaceAll("ph", "f")
    .replaceAll("x", "ks")
    .replaceAll("yo", "e")
    .replaceAll("yu", "iu")
    .replaceAll("ya", "ia")
    .replaceAll("iy", "ii")
    .replaceAll("yy", "ii");
}

export function employerTerms(name: string) {
  const normalized = normalize(name);
  const full = fold(normalized);
  const brand = fold(
    normalized
      .replace(/^(?:ооо|зао|оао|пао|ао|ип|llc|jsc)(?=[^\p{L}\p{N}])/u, "")
      .replace(/[\s.,:/–—-]+(?:it|ит|llc|inc|ltd)[.\s]*$/u, ""),
  );
  return { full, phonetic: phonetic(full), brand: phonetic(brand) };
}
export function companyMatches(query: string) {
  const text = fold(normalize(query));
  const sound = phonetic(text);
  // An optional industry suffix matches only the whole short name, never a subsidiary prefix.
  const bankStem = sound.endsWith("bank") ? sound.slice(0, -4) : "";
  return (terms: ReturnType<typeof employerTerms> | undefined) =>
    !!terms &&
    !!text &&
    (terms.full.includes(text) ||
      terms.phonetic.includes(sound) ||
      (bankStem.length >= 3 && terms.brand === bankStem));
}
