import {
  nameVariants,
  nameWords,
  spellings,
  type NameParts,
  type NameVariants,
  type ShortNames,
} from "./name-variants.js";
import { canNameSeveral } from "./text-marks.js";

export type Officer = { name: NameParts };

/** A person's name read from a text, and as the text spells it. */
export type PersonName = ReadName & { shown: string };

/**
 * How closely a name fits an officer (design decision 23.1), lower first: the
 * first name, the middle name, then the suffix.
 */
export type Fit = readonly [first: number, middle: number, suffix: number];

/** Orders two fits, the closer first. */
export function compareFit(left: Fit, right: Fit): number {
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/**
 * What a text gives before officers are ranked: a reason, or the candidates
 * with the plain name the text is, or the candidates alone when AI must read
 * the names.
 */
export type TextRead<T extends Officer> =
  | { reason: "not-a-person" | "no-officer" }
  | { candidates: T[]; names: [PersonName] }
  | { candidates: T[] };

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

/**
 * The suffix a word is when it stands at the end of a "LAST,FIRST MIDDLE" name
 * part ("jr", "sr", "ii", "iii", "iv", or one written out); undefined for any
 * other word. I and V are a middle initial there.
 */
export const suffixBesideName = (
  word: string | undefined,
): string | undefined =>
  isSuffixBeforeLast(word)
    ? word
    : word === undefined
      ? undefined
      : WRITTEN_OUT[word];

/**
 * An officer's stored last name as words, without a suffix stored at its end
 * ("Smith Jr" is "smith"), and the officer's suffix: the stored suffix when it
 * is one, else the one at the end of the last name.
 */
export function storedLastName(officer: Officer): {
  last: string[];
  suffix: string | undefined;
} {
  const last = nameWords(officer.name.last);
  const inLast =
    last.length > 1 && SUFFIXES.has(last.at(-1)!) ? last.pop() : undefined;
  const stored = nameWords(officer.name.suffix ?? "");
  return {
    last,
    suffix:
      stored.length === 1 && SUFFIXES.has(stored[0]!) ? stored[0] : inLast,
  };
}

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
  /** The stored first name without punctuation; never empty. */
  firstSpellings: [string, ...string[]];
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
 * Reads the person a text names and finds the officers of one agency the name
 * fits. Two names match when the first, middle and last names each fit: either
 * side as written is a variant of the other. Which of them is linked is for the
 * caller (design decisions 23 and 25).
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

  const preparedOfficers = new WeakMap<Officer, Prepared | null>();
  function prepare(officer: Officer): Prepared | null {
    const known = preparedOfficers.get(officer);
    if (known !== undefined) return known;
    const { last, suffix } = storedLastName(officer);
    const first = nameWords(officer.name.first);
    const middle = nameWords(officer.name.middle ?? "");
    const [firstSpelling, ...otherFirstSpellings] = spellings(
      officer.name.first,
    );
    // A stored first name with no letters or digits: never a candidate, like
    // a missing last name (design decision 3; owner, 2026-12-21).
    if (firstSpelling === undefined) {
      preparedOfficers.set(officer, null);
      return null;
    }
    const prepared: Prepared = {
      first,
      last,
      middle,
      suffix,
      initialOnly: first.length === 1 && first[0]!.length === 1,
      firstSpellings: [firstSpelling, ...otherFirstSpellings],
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

  // How the name fits the officer, or undefined when it does not.
  function fit(name: ReadName, officer: Prepared): Fit | undefined {
    const person = split(name, officer);
    if (person === undefined) return undefined;
    if (
      person.suffix !== undefined &&
      officer.suffix !== undefined &&
      person.suffix !== officer.suffix
    )
      return undefined;
    const variants = variantsOf({
      first: person.first,
      middle: person.middle.join(" "),
      last: officer.last.join(" "),
    });
    const officerFits = variants.first.includes(officer.variants.first[0]!);
    const personFits = officer.variants.first.includes(variants.first[0]!);
    if (!officerFits && !personFits) return undefined;
    // With one middle name only, the name without it must be the shorter form:
    // M Cantu can be Melissa Patricia Cantu, Melissa Cantu not M Patricia Cantu.
    if (officer.middle.length === 0 && person.middle.length > 0 && !officerFits)
      return undefined;
    if (person.middle.length === 0 && officer.middle.length > 0 && !personFits)
      return undefined;
    const middleFits = variants.middle.every((forms, index) => {
      const other = officer.variants.middle[index];
      return (
        other === undefined ||
        forms.includes(other[0]!) ||
        other.includes(forms[0]!)
      );
    });
    if (!middleFits) return undefined;
    const personSpellings = spellings(person.first);
    const firstFit = officer.firstSpellings.some((spelling) =>
      personSpellings.includes(spelling),
    )
      ? 0
      : person.first.replace(/ /g, "").length === 1 ||
          officer.firstSpellings[0].replace(/ /g, "").length === 1
        ? 2
        : 1;
    const middleFit =
      person.middle.length === 0 || officer.middle.length === 0
        ? 2
        : person.middle.every(
              (word, index) =>
                officer.middle[index] === undefined ||
                officer.middle[index] === word,
            )
          ? 0
          : 1;
    const suffixFit =
      person.suffix !== undefined && officer.suffix !== undefined
        ? 0
        : person.suffix === undefined && officer.suffix === undefined
          ? 1
          : 2;
    return [firstFit, middleFit, suffixFit];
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
     * Reads a text before any officer is ranked: who can be named (the
     * candidates, officers whose last name and a form of the first name are in
     * the text) and, when the text is a plain name that fits one of them, that
     * name. Without a name, AI must read the text.
     */
    readText<T extends Officer>(
      text: string,
      officers: readonly T[],
    ): TextRead<T> {
      if (isUnnamed(text)) return { reason: "not-a-person" };
      const words = nameWords(text);
      const candidates = officers.filter((officer) => {
        const prepared = prepare(officer);
        return prepared !== null && isCandidate(words, prepared);
      });
      if (candidates.length === 0) return { reason: "no-officer" };
      if (canNameSeveral(text)) return { candidates };
      const sections = parts(text);
      for (const candidate of candidates) {
        const officer = prepare(candidate)!;
        const name = plainName(text, sections, officer);
        if (name === undefined || fit(name, officer) === undefined) continue;
        return { candidates, names: [name] };
      }
      return { candidates };
    },

    /** A name that AI read from a text. */
    readName(name: string): PersonName | { reason: "not-a-person" } {
      if (isUnnamed(name)) return { reason: "not-a-person" };
      return { words: nameWords(name), suffix: undefined, shown: name };
    },

    /**
     * The candidates the name fits, the closest fit first (design decision
     * 23.1). Officers who fit equally keep their order.
     */
    fitting<T extends Officer>(
      name: PersonName,
      candidates: readonly T[],
    ): { officer: T; fit: Fit }[] {
      return candidates
        .flatMap((officer) => {
          const prepared = prepare(officer);
          const found = prepared === null ? undefined : fit(name, prepared);
          return found === undefined ? [] : [{ officer, fit: found }];
        })
        .sort((left, right) => compareFit(left.fit, right.fit));
    },
  };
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
