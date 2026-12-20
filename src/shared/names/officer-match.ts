import {
  firstNameVariants,
  nameVariants,
  nameWords,
  type NameParts,
  type ShortNames,
} from "./name-variants.js";

export type Officer = { personnelId: string; name: NameParts };

export type OfficerMatch<T extends Officer> =
  | { status: "matched"; officer: T }
  | { status: "no-match"; reason: "no-officer" | "several-officers" }
  /** Only the person's own name, read from the text, can settle it. */
  | { status: "name-needed" };

// Words that stand beside a name in a party line and are never part of it.
const BESIDE_A_NAME = new Set(
  (
    "officer officers ofc ofcr off sgt sergeant lt lieutenant capt captain cpt " +
    "chief deputy deputies dep det detective cpl corporal sheriff constable " +
    "trooper agent special investigator inspector commander major patrol police " +
    "reserve senior assistant asst dr mr mrs ms jailer marshal ranger the an " +
    "individual individually badge fnu and in his her official capacity as hon " +
    "honorable judge defendant interim former warden"
  ).split(" "),
);
const SUFFIXES: Record<string, string> = {
  jr: "jr",
  junior: "jr",
  sr: "sr",
  i: "i",
  ii: "ii",
  iii: "iii",
  iv: "iv",
  v: "v",
};

const sentence = (words: readonly string[]) => words.join(" ");

function indexOfRun(words: readonly string[], run: readonly string[]): number {
  for (let at = 0; at + run.length <= words.length; at += 1)
    if (run.every((word, index) => words[at + index] === word)) return at;
  return -1;
}

/** Whether `run` is in `words`, word for word and in order. */
export function hasWords(
  words: readonly string[],
  run: readonly string[],
): boolean {
  return run.length > 0 && indexOfRun(words, run) !== -1;
}

function suffixOf(value: string | null | undefined): string | undefined {
  const words = nameWords(value ?? "");
  return words.length === 1 ? SUFFIXES[words[0]!] : undefined;
}

/** The whole text as a name that ends with `last`, or undefined. */
function readName(
  words: readonly string[],
  last: readonly string[],
): NameParts | undefined {
  let rest = [...words];
  let suffix: string | undefined;
  const end = SUFFIXES[rest.at(-1) ?? ""];
  if (end !== undefined && rest.length > last.length + 1) {
    suffix = end;
    rest = rest.slice(0, -1);
  }
  const given = rest.slice(0, -last.length);
  if (
    given.length === 0 ||
    sentence(rest.slice(-last.length)) !== sentence(last)
  )
    return undefined;
  return {
    first: given[0]!,
    middle: sentence(given.slice(1)),
    last: sentence(last),
    suffix,
  };
}

// "Smith, John A." is read as "John A. Smith". Only a comma right after the
// last name does that: "John Smith, Jr." is left as it is.
function lastNameMovedToEnd(text: string, last: readonly string[]): string[] {
  const comma = text.indexOf(",");
  if (comma === -1) return nameWords(text);
  const before = nameWords(text.slice(0, comma));
  const after = nameWords(text.slice(comma + 1));
  if (after.length === 0 || after.every((word) => word in SUFFIXES))
    return nameWords(text);
  const beside = before.slice(0, -last.length);
  return sentence(before.slice(-last.length)) === sentence(last) &&
    beside.every((word) => BESIDE_A_NAME.has(word))
    ? [...beside, ...after, ...last]
    : nameWords(text);
}

/**
 * The officer a text names, among the officers of one agency.
 *
 * Two names match when the longest form of either one, its name as written, is
 * among the variants of the other. `nameInText` is the person's name once
 * something has read it from the text; without it the text must be a name with
 * nothing beside it but ranks and standard wording.
 */
export function createOfficerMatcher(shortNames: ShortNames) {
  const firsts = new Map<string, string[]>();
  const variants = new Map<string, Set<string>>();
  const firstForms = (first: string): string[] => {
    const known = firsts.get(first);
    if (known !== undefined) return known;
    const made = firstNameVariants(first, shortNames);
    firsts.set(first, made);
    return made;
  };
  const written = (name: NameParts) =>
    sentence(nameWords([name.first, name.middle ?? "", name.last].join(" ")));
  const variantsOf = (name: NameParts): Set<string> => {
    const key = JSON.stringify([name.first, name.middle ?? "", name.last]);
    const known = variants.get(key);
    if (known !== undefined) return known;
    const made = new Set(nameVariants(name, shortNames));
    variants.set(key, made);
    return made;
  };

  function sameName(left: NameParts, right: NameParts): boolean {
    const suffixes = [suffixOf(left.suffix), suffixOf(right.suffix)];
    if (
      suffixes[0] !== undefined &&
      suffixes[1] !== undefined &&
      suffixes[0] !== suffixes[1]
    )
      return false;
    return (
      variantsOf(left).has(written(right)) ||
      variantsOf(right).has(written(left))
    );
  }

  function isCandidate(words: readonly string[], name: NameParts): boolean {
    return (
      hasWords(words, nameWords(name.last)) &&
      firstForms(name.first).some((first) => hasWords(words, first.split(" ")))
    );
  }

  function matches(text: string, officer: Officer): boolean {
    const last = nameWords(officer.name.last);
    const own = new Set([...nameWords(officer.name.first), ...last]);
    const words = lastNameMovedToEnd(text, last).filter(
      (word) => own.has(word) || !(BESIDE_A_NAME.has(word) || /\d/.test(word)),
    );
    const name = readName(words, last);
    return name !== undefined && sameName(officer.name, name);
  }

  return function matchOfficer<T extends Officer>(
    text: string,
    officers: readonly T[],
    nameInText?: string,
  ): OfficerMatch<T> {
    const words = nameWords(text);
    const candidates = officers.filter((officer) =>
      isCandidate(words, officer.name),
    );
    const fitting = candidates.filter((officer) =>
      matches(nameInText ?? text, officer),
    );
    const people = new Set(fitting.map((officer) => officer.personnelId));
    if (people.size > 1)
      return { status: "no-match", reason: "several-officers" };
    if (fitting.length > 0) return { status: "matched", officer: fitting[0]! };
    return candidates.length === 0 || nameInText !== undefined
      ? { status: "no-match", reason: "no-officer" }
      : { status: "name-needed" };
  };
}
