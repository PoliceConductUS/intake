/** A person's name in parts. Nothing but `first` and `last` is required. */
export type NameParts = {
  prefix?: string | null;
  first: string;
  middle?: string | null;
  last: string;
  suffix?: string | null;
};

/** The other first names a first name is used for, in both directions. */
export type ShortNames = (first: string) => Iterable<string>;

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

/** A first name, its initial, and the names `shortNames` gives for it. */
export function firstNameVariants(
  first: string,
  shortNames: ShortNames,
): string[] {
  const written = nameWords(first).join(" ");
  if (written === "") return [];
  return [
    ...new Set([
      written,
      written[0]!,
      ...[...shortNames(written)].map((name) => nameWords(name).join(" ")),
    ]),
  ];
}

/**
 * Every usual way to write a name: each form of the first name, with the
 * middle name, its initials or neither, and the last name. The first name is
 * never left out. The prefix and suffix are not part of a variant.
 */
export function nameVariants(
  name: NameParts,
  shortNames: ShortNames,
): string[] {
  const middle = nameWords(name.middle ?? "");
  const last = nameWords(name.last).join(" ");
  if (last === "") return [];
  const middles = new Set([
    middle.join(" "),
    middle.map((word) => word[0]).join(" "),
    "",
  ]);
  return [
    ...new Set(
      firstNameVariants(name.first, shortNames).flatMap((first) =>
        [...middles].map((part) =>
          [first, part, last].filter((word) => word !== "").join(" "),
        ),
      ),
    ),
  ];
}
