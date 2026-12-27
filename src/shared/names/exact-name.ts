import { nameWords } from "./name-variants.js";
import { suffixBesideName, type Officer } from "./officer-match.js";

/**
 * A name a source writes as "LAST,FIRST MIDDLE": the last name without spaces
 * or hyphens, the words after the comma without the suffix, and the suffix.
 * Two texts with the same `key` are the same name.
 */
export type LastFirstName = {
  last: string;
  given: string[];
  suffix: string | null;
  key: string;
};

/**
 * Reads "LAST,FIRST MIDDLE", with a suffix after the given names or after the
 * last name. Capitals, accents and punctuation do not count. Null for a text
 * with no comma, no last name or no first name: it is no officer's name.
 */
export function readLastFirstName(text: string): LastFirstName | null {
  const comma = text.indexOf(",");
  if (comma === -1) return null;
  const lastWords = nameWords(text.slice(0, comma));
  const given = nameWords(text.slice(comma + 1));
  let suffix: string | null = null;
  for (const words of [given, lastWords]) {
    const found = words.length > 1 ? suffixBesideName(words.at(-1)) : undefined;
    if (suffix === null && found !== undefined) {
      suffix = found;
      words.pop();
    }
  }
  const last = lastWords.join("");
  if (last === "" || given.length === 0) return null;
  return {
    last,
    given,
    suffix,
    key: [last, given.join(" "), suffix ?? ""].join("|"),
  };
}

const fitsMiddle = (written: string, stored: string) =>
  written === stored ||
  (written.length === 1 && stored.startsWith(written)) ||
  (stored.length === 1 && written.startsWith(stored));

/**
 * The one officer a name is, among the officers given: the officer whose
 * stored first and last name are the name's, word for word. No short name, no
 * initial and no other variant fits, and the suffix is not compared. When
 * several officers have that first and last name, the middle name decides: a
 * middle name or initial in the name must fit the officer's, and a name with
 * none is the officer with none. Undefined when that is not exactly one
 * officer.
 */
export function officerNamed<T extends Officer>(
  name: LastFirstName,
  officers: readonly T[],
): T | undefined {
  const same = officers.flatMap((officer) => {
    const first = nameWords(officer.name.first);
    if (
      first.length === 0 ||
      nameWords(officer.name.last).join("") !== name.last ||
      first.length > name.given.length ||
      first.some((word, index) => word !== name.given[index])
    )
      return [];
    return [{ officer, middle: name.given.slice(first.length) }];
  });
  if (same.length <= 1) return same[0]?.officer;
  const fitting = same.filter(({ officer, middle }) => {
    const stored = nameWords(officer.name.middle ?? "");
    return middle.length === 0
      ? stored.length === 0
      : middle.length <= stored.length &&
          middle.every((word, index) => fitsMiddle(word, stored[index]!));
  });
  return fitting.length === 1 ? fitting[0]!.officer : undefined;
}
