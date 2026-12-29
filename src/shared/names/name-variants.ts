/** A person's name in parts. Nothing but `first` and `last` is required. */
export type NameParts = {
  first: string;
  middle?: string | null;
  last: string;
  suffix?: string | null;
};

/** The other first names a first name is used for, in both directions. */
export type ShortNames = (first: string) => Iterable<string>;

/** The variants of each part. The first one is the part as written. */
export type NameVariants = {
  first: string[];
  /** For each word of the middle name. */
  middle: string[][];
  last: string[];
  suffix: string[];
};

/**
 * The words of a name or text, without capitals, accents or punctuation. An
 * apostrophe joins ("O'Brien" is one word); other punctuation separates.
 */
export function nameWords(value: string): string[] {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/** A name without punctuation. Initials have two spellings: "K.C." is also "KC". */
export function spellings(name: string): string[] {
  const words = nameWords(name);
  if (words.length === 0) return [];
  return words.length > 1 && words.every((word) => word.length === 1)
    ? [words.join(" "), words.join("")]
    : [words.join(" ")];
}

const withInitial = (word: string) => [...new Set([word, word[0]!])];

/**
 * Every usual way to write each part of a name. Which of them make a match is
 * for the caller to decide.
 */
export function nameVariants(
  name: NameParts,
  shortNames: ShortNames,
): NameVariants {
  const first = spellings(name.first);
  return {
    first: [
      ...new Set([
        ...first,
        ...first.slice(0, 1).map((written) => written[0]!),
        ...(first.length === 0 ? [] : shortNames(name.first)),
      ]),
    ],
    middle: nameWords(name.middle ?? "").map(withInitial),
    last: spellings(nameWords(name.last).join(" ")).slice(0, 1),
    suffix: spellings(name.suffix ?? "").slice(0, 1),
  };
}
