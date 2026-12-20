import {
  nameVariants,
  nameWords,
  type NameParts,
  type NameVariants,
  type ShortNames,
} from "./name-variants.js";
import { canNameSeveral } from "./text-marks.js";

export type Officer = { name: NameParts };

/**
 * What became of one person a text names. `name` is the person's name, first
 * name first, when it is known and names someone.
 */
export type PersonMatch<T extends Officer> =
  | { officer: T; name: string }
  | { reason: "no-officer" | "several-officers"; name?: string }
  | { reason: "not-a-person" };

// Ranks and standard wording that stand beside a name.
const BESIDE_A_NAME = new Set(
  (
    "officer officers ofc ofcr off sgt sergeant lt lieutenant capt captain cpt " +
    "chief deputy deputies dep det detective cpl corporal sheriff constable " +
    "trooper agent special investigator inspector commander patrol police " +
    "reserve senior assistant asst dr mr mrs ms jailer the individual " +
    "individually badge fnu official capacity honorable judge defendant interim " +
    "former warden"
  ).split(" "),
);
const isBeside = (word: string) => BESIDE_A_NAME.has(word) || /\d/.test(word);

const SUFFIXES = new Set(["jr", "sr", "i", "ii", "iii", "iv", "v"]);
// These can also be the start of a rank ("Senior Corporal", "2nd Lieutenant").
const WRITTEN_OUT: Readonly<Record<string, string>> = {
  senior: "sr",
  junior: "jr",
  "2nd": "ii",
  "3rd": "iii",
  "4th": "iv",
  "5th": "v",
};
const suffixOf = (word: string | undefined): string | undefined =>
  word === undefined
    ? undefined
    : SUFFIXES.has(word)
      ? word
      : WRITTEN_OUT[word];
// Before the last name, I and V are a middle initial.
const isSuffixBeforeLast = (word: string | undefined) =>
  word !== undefined && SUFFIXES.has(word) && word !== "i" && word !== "v";

/** Whether `run` is in `words`, word for word and in order. */
export function hasWords(
  words: readonly string[],
  run: readonly string[],
): boolean {
  return run.length > 0 && indexOfRun(words, run) !== -1;
}

function indexOfRun(words: readonly string[], run: readonly string[]): number {
  for (let at = 0; at + run.length <= words.length; at += 1)
    if (run.every((word, index) => words[at + index] === word)) return at;
  return -1;
}

/**
 * How many of `words`, from the place `at`, are the last name. Spaces do not
 * count: "McCann" is "Mc Cann". A letter alone is a middle initial, not the
 * start of the last name ("John P Rice" is not John Price), unless the last name
 * is stored that way or the letter is O ("O Rourke"). 0 when it is not there.
 */
function lastNameLength(
  words: readonly string[],
  at: number,
  last: readonly string[],
): number {
  if (last.length === 0) return 0;
  if (last.every((word, index) => words[at + index] === word))
    return last.length;
  const whole = last.join("");
  let read = "";
  for (let index = at; index < words.length; index += 1) {
    const word = words[index]!;
    if (word.length === 1 && word !== "o" && !last.includes(word)) return 0;
    read += word;
    if (read === whole) return index + 1 - at;
    if (!whole.startsWith(read)) return 0;
  }
  return 0;
}

// How many words at the end of `words` are the last name.
function lastNameAtEnd(
  words: readonly string[],
  last: readonly string[],
): number {
  for (let at = 0; at < words.length; at += 1) {
    const length = lastNameLength(words, at, last);
    if (length > 0 && at + length === words.length) return length;
  }
  return 0;
}

type Word = { word: string; start: number; end: number };

// The words of each part of the text between commas, with their places in it.
function parts(text: string): Word[][] {
  const found: Word[][] = [[]];
  for (const match of text.matchAll(/,|[\p{L}\p{M}\p{N}'’‘`]+\.?/gu)) {
    if (match[0] === ",") {
      found.push([]);
      continue;
    }
    const start = match.index;
    for (const word of nameWords(match[0]))
      found.at(-1)!.push({ word, start, end: start + match[0].length });
  }
  return found.filter((words) => words.length > 0);
}
const wordsOf = (tokens: readonly Word[]) => tokens.map(({ word }) => word);

/** A person's name from a text: the words first name first, and the suffix. */
type ReadName = { words: string[]; suffix: string | undefined };

type Prepared = {
  first: string[];
  last: string[];
  middle: string[];
  suffix: string | undefined;
  initialOnly: boolean;
  /** A word of the first or last name is also a rank or standard wording. */
  hasTitleWord: boolean;
  variants: NameVariants;
};

const UNNAMED = [
  /^(?:john|jane) (?:doe|roe)(?: \d\w*)*$/,
  /^(?:(?:john|jane) )?(?:does?|roes?)(?: \d\w*)+$/,
];

const isNumber = ({ word }: Word) => /^\d/.test(word);
const notNumber = (word: Word) => !isNumber(word);

// John Doe, Jane Roe 2, Does 1-10: no particular person.
function isUnnamed(text: string): boolean {
  const comma = parts(text);
  const lastFirst =
    comma.length > 1 && /^(?:doe|roe)$/.test(comma[0]!.at(-1)!.word);
  const ordered = lastFirst
    ? [
        ...comma[1]!.filter(notNumber),
        ...comma[0]!,
        ...comma[1]!.filter(isNumber),
        ...comma.slice(2).flat(),
      ]
    : comma.flat();
  const words = wordsOf(ordered).filter((word) => !BESIDE_A_NAME.has(word));
  while (/^\d/.test(words[0] ?? "")) words.shift();
  return UNNAMED.some((pattern) => pattern.test(words.join(" ")));
}

/**
 * Finds the officer a text names, among officers of one agency who can match.
 *
 * Two names match when the first, middle and last names each fit: either side
 * as written is a variant of the other.
 */
export function createOfficerMatcher(shortNames: ShortNames) {
  const made = new Map<string, NameVariants>();
  const variantsOf = (name: NameParts): NameVariants => {
    const key = [name.first, name.middle ?? "", name.last].join("\n");
    const known = made.get(key);
    if (known !== undefined) return known;
    const variants = nameVariants(name, shortNames);
    made.set(key, variants);
    return variants;
  };

  const preparedOfficers = new WeakMap<Officer, Prepared>();
  function prepare(officer: Officer): Prepared {
    const known = preparedOfficers.get(officer);
    if (known !== undefined) return known;
    const last = nameWords(officer.name.last);
    const inLast =
      last.length > 1 && SUFFIXES.has(last.at(-1)!) ? last.pop() : undefined;
    const stored = nameWords(officer.name.suffix ?? "");
    const first = nameWords(officer.name.first);
    const middle = nameWords(officer.name.middle ?? "");
    const prepared = {
      first,
      last,
      middle,
      suffix:
        stored.length === 1 && SUFFIXES.has(stored[0]!) ? stored[0] : inLast,
      initialOnly: first.length === 1 && first[0]!.length === 1,
      hasTitleWord: [...first, ...last].some((word) => BESIDE_A_NAME.has(word)),
      variants: variantsOf({ ...officer.name, last: last.join(" ") }),
    };
    preparedOfficers.set(officer, prepared);
    return prepared;
  }

  function isCandidate(words: readonly string[], officer: Prepared): boolean {
    const at = words.findIndex(
      (_, index) => lastNameLength(words, index, officer.last) > 0,
    );
    if (at === -1) return false;
    const length = lastNameLength(words, at, officer.last);
    if (officer.initialOnly)
      return words.some(
        (word, index) =>
          (index < at || index >= at + length) &&
          word.startsWith(officer.first[0]!),
      );
    return officer.variants.first.some((form) =>
      hasWords(words, form.split(" ")),
    );
  }

  // Splits a name with the officer's stored name: the last name off the end,
  // the longest form of the first name off the front, the rest is the middle.
  function split(
    name: ReadName,
    officer: Prepared,
  ):
    | { first: string; middle: string[]; suffix: string | undefined }
    | undefined {
    let words = name.words;
    let suffix = name.suffix;
    let lastLength = lastNameAtEnd(words, officer.last);
    if (lastLength === 0) {
      // Only a suffix can follow the last name, and there is only one.
      if (suffix !== undefined) return undefined;
      suffix = suffixOf(words.at(-1));
      words = words.slice(0, -1);
      lastLength = lastNameAtEnd(words, officer.last);
      if (suffix === undefined || lastLength === 0) return undefined;
    }
    let given = words.slice(0, words.length - lastLength);
    if (given.length > 1 && isSuffixBeforeLast(given.at(-1))) {
      suffix ??= given.at(-1);
      given = given.slice(0, -1);
    }
    if (given.length === 0) return undefined;
    const length = Math.max(
      1,
      ...officer.variants.first
        .map((form) => form.split(" "))
        .filter((form) => form.every((word, index) => given[index] === word))
        .map((form) => form.length),
    );
    return {
      first: given.slice(0, length).join(" "),
      middle: given.slice(length),
      suffix,
    };
  }

  function fits(name: ReadName, officer: Prepared): boolean {
    const person = split(name, officer);
    if (person === undefined) return false;
    if (
      person.suffix !== undefined &&
      officer.suffix !== undefined &&
      person.suffix !== officer.suffix
    )
      return false;
    const variants = variantsOf({
      first: person.first,
      middle: person.middle.join(" "),
      last: officer.last.join(" "),
    });
    const officerFits = variants.first.includes(officer.variants.first[0]!);
    const personFits = officer.variants.first.includes(variants.first[0]!);
    if (!officerFits && !personFits) return false;
    // With one middle name only, the name without it must be the shorter form:
    // M Cantu can be Melissa Patricia Cantu, Melissa Cantu not M Patricia Cantu.
    if (officer.middle.length === 0 && person.middle.length > 0 && !officerFits)
      return false;
    if (person.middle.length === 0 && officer.middle.length > 0 && !personFits)
      return false;
    return variants.middle.every((forms, index) => {
      const other = officer.variants.middle[index];
      return (
        other === undefined ||
        forms.includes(other[0]!) ||
        other.includes(forms[0]!)
      );
    });
  }

  // The text as this officer's name with nothing beside it but ranks and
  // standard wording, or undefined. `shown` is the name as the text spells it.
  function plainName(
    text: string,
    sections: readonly Word[][],
    officer: Prepared,
  ): (ReadName & { shown: string }) | undefined {
    if (officer.hasTitleWord) return undefined;
    const read =
      lastNameFirst(sections, officer.last) ?? firstNameFirst(sections);
    if (read === undefined) return undefined;
    const name = { words: wordsOf(read.name), suffix: read.suffix };
    const person = split(name, officer);
    if (
      person === undefined ||
      (officer.initialOnly
        ? person.first !== officer.first[0]
        : !officer.variants.first.includes(person.first)) ||
      (person.middle.length > 1 &&
        person.middle.join(" ") !== officer.middle.join(" "))
    )
      return undefined;
    let shown = "";
    let end = 0;
    for (const word of [...read.name, ...read.suffixWords]) {
      // Words that stand together keep the space or hyphen between them.
      const between = word.start >= end ? text.slice(end, word.start) : " ";
      if (shown !== "")
        shown += /^[-\s]*$/.test(between) ? between.replace(/\s+/g, " ") : " ";
      shown += text.slice(word.start, word.end);
      end = word.end;
    }
    return { ...name, shown };
  }

  return {
    /**
     * The result for a text that needs no AI, with the candidates when it does:
     * officers whose last name and a form of the first name are in the text.
     */
    readText<T extends Officer>(
      text: string,
      officers: readonly T[],
    ): { result: PersonMatch<T> } | { candidates: T[] } {
      if (isUnnamed(text)) return { result: { reason: "not-a-person" } };
      const words = nameWords(text);
      const candidates = officers.filter((officer) =>
        isCandidate(words, prepare(officer)),
      );
      if (candidates.length === 0) return { result: { reason: "no-officer" } };
      if (canNameSeveral(text)) return { candidates };
      const sections = parts(text);
      for (const candidate of candidates) {
        const officer = prepare(candidate);
        const name = plainName(text, sections, officer);
        if (name === undefined || !fits(name, officer)) continue;
        return { result: among(name, name.shown, candidates) };
      }
      return { candidates };
    },

    /** The result for one name that AI read from the text. */
    matchName<T extends Officer>(
      name: string,
      candidates: readonly T[],
    ): PersonMatch<T> {
      if (isUnnamed(name)) return { reason: "not-a-person" };
      return among(
        { words: nameWords(name), suffix: undefined },
        name,
        candidates,
      );
    },
  };

  function among<T extends Officer>(
    name: ReadName,
    shown: string,
    candidates: readonly T[],
  ): PersonMatch<T> {
    const fitting = candidates.filter((officer) =>
      fits(name, prepare(officer)),
    );
    if (fitting.length === 1) return { officer: fitting[0]!, name: shown };
    return {
      reason: fitting.length === 0 ? "no-officer" : "several-officers",
      name: shown,
    };
  }
}

type PlainRead = {
  name: Word[];
  suffix: string | undefined;
  suffixWords: Word[];
};

function withoutBeside(words: readonly Word[]): Word[] {
  const start = words.findIndex(({ word }) => !isBeside(word));
  return start === -1 ? [] : words.slice(start);
}

// The words after a name: a suffix directly after it, then only ranks and
// standard wording. Undefined when there is anything else, or when a suffix
// written out can be the start of a rank.
function afterName(
  words: readonly Word[],
): { suffixWords: Word[] } | undefined {
  const [next, ...rest] = words;
  if (next === undefined) return { suffixWords: [] };
  if (!rest.every(({ word }) => isBeside(word))) return undefined;
  if (suffixOf(next.word) !== undefined)
    return next.word in WRITTEN_OUT && rest.length > 0
      ? undefined
      : { suffixWords: [next] };
  return isBeside(next.word) ? { suffixWords: [] } : undefined;
}

// "Smith, John A.", "Officer Smith Jr., John", "Smith, Sgt. John, V"
function lastNameFirst(
  sections: readonly Word[][],
  last: readonly string[],
): PlainRead | undefined {
  const [before, after, ...more] = sections;
  if (before === undefined || after === undefined) return undefined;
  const front = withoutBeside(before);
  const length = lastNameLength(wordsOf(front), 0, last);
  if (length === 0) return undefined;
  const own = front.slice(0, length);
  const ownSuffix = front.slice(length);
  if (
    ownSuffix.length > 1 ||
    (ownSuffix.length === 1 && suffixOf(ownSuffix[0]!.word) === undefined)
  )
    return undefined;
  const given = withoutBeside(after);
  const end = given.findIndex(
    ({ word }) => isBeside(word) || word === "junior",
  );
  const name = end === -1 ? given : given.slice(0, end);
  const tail = afterName(end === -1 ? [] : given.slice(end));
  // "Smith, John Jr."
  if (
    tail?.suffixWords.length === 0 &&
    name.length > 1 &&
    isSuffixBeforeLast(name.at(-1)!.word)
  )
    tail.suffixWords = [name.pop()!];
  const following = afterSections(more, tail?.suffixWords ?? []);
  if (name.length === 0 || tail === undefined || following === undefined)
    return undefined;
  const suffixWords = ownSuffix.length > 0 ? ownSuffix : following;
  return {
    name: [...name, ...own],
    suffix: suffixOf(suffixWords[0]?.word),
    suffixWords,
  };
}

// "Sgt. John Smith #4412", "John Smith, Jr., Sergeant"
function firstNameFirst(sections: readonly Word[][]): PlainRead | undefined {
  const from = sections.findIndex((words) => withoutBeside(words).length > 0);
  if (from === -1) return undefined;
  const words = withoutBeside(sections[from]!);
  const end = words.findIndex(({ word }) => isBeside(word));
  const name = end === -1 ? words : words.slice(0, end);
  const tail = afterName(end === -1 ? [] : words.slice(end));
  if (tail === undefined) return undefined;
  // "John Smith Junior Deputy": the word can belong to the rank.
  if (end !== -1 && name.at(-1)!.word === "junior") return undefined;
  const suffixWords = afterSections(sections.slice(from + 1), tail.suffixWords);
  return suffixWords === undefined
    ? undefined
    : { name, suffix: suffixOf(suffixWords[0]?.word), suffixWords };
}

// The parts after the name: the suffix, if it is not known yet, then only ranks
// and standard wording.
function afterSections(
  sections: readonly Word[][],
  known: Word[],
): Word[] | undefined {
  let suffixWords = known;
  for (const [index, words] of sections.entries()) {
    if (
      words.every(({ word }) => isBeside(word)) &&
      (index > 0 || suffixWords.length > 0)
    )
      continue;
    const read = afterName(words);
    if (read === undefined) return undefined;
    if (suffixWords.length === 0) suffixWords = read.suffixWords;
  }
  return suffixWords;
}
