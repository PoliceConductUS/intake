import { nameWords } from "./name-variants.js";
import {
  storedLastName,
  suffixBesideName,
  type Officer,
} from "./officer-match.js";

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
 * initial and no other variant fits. A suffix at the end of a stored last name
 * is read out of it, as the shared name matching reads one; a stored last name
 * that ends in V or I is also the name's last name with that letter.
 *
 * - One officer has that first and last name: that officer, unless the name
 *   has a middle name or initial that does not fit the officer's stored middle
 *   name; then nobody. A name with no middle name fits, and so does any middle
 *   name when the officer has none stored. The suffix is not compared.
 * - Several officers have it: the suffix decides first, when it fits any (a
 *   name with no suffix is an officer with none) whom the name's middle name
 *   also fits. Among several that are left the middle name decides: a middle
 *   name or initial in the name must fit the officer's, and a name with none
 *   is the officer with none.
 *
 * Undefined when that is not exactly one officer.
 */
export function officerNamed<T extends Officer>(
  name: LastFirstName,
  officers: readonly T[],
): T | undefined {
  const same = officers.flatMap((officer) => {
    const first = nameWords(officer.name.first);
    const stored = storedLastName(officer);
    // A V or an I at the end of a last name stays in the name's last name
    // (`readLastFirstName`), so the stored last name is compared whole as well.
    if (
      first.length === 0 ||
      (stored.last.join("") !== name.last &&
        nameWords(officer.name.last).join("") !== name.last) ||
      first.length > name.given.length ||
      first.some((word, index) => word !== name.given[index])
    )
      return [];
    return [
      {
        officer,
        written: name.given.slice(first.length),
        middle: nameWords(officer.name.middle ?? ""),
        suffix: stored.suffix ?? null,
      },
    ];
  });
  type Candidate = (typeof same)[number];
  const fits = ({ written, middle }: Candidate) =>
    written.length <= middle.length &&
    written.every((word, index) => fitsMiddle(word, middle[index]!));
  // The one officer with the name: only a middle name that conflicts with a
  // stored one says it is somebody else.
  const one = (candidate: Candidate | undefined) =>
    candidate === undefined ||
    (candidate.written.length > 0 &&
      candidate.middle.length > 0 &&
      !fits(candidate))
      ? undefined
      : candidate.officer;
  if (same.length <= 1) return one(same[0]);
  // The suffix and the middle name narrow together: an officer with the
  // name's suffix whom the name's middle name does not fit is not left alone
  // to take the name from an officer whom it fits.
  const withSuffix = same.filter(
    (candidate) =>
      candidate.suffix === name.suffix &&
      (candidate.written.length === 0 || fits(candidate)),
  );
  const left = withSuffix.length > 0 ? withSuffix : same;
  if (left.length === 1) return one(left[0]);
  const fitting = left.filter((candidate) =>
    candidate.written.length === 0
      ? candidate.middle.length === 0
      : fits(candidate),
  );
  return fitting.length === 1 ? fitting[0]!.officer : undefined;
}
