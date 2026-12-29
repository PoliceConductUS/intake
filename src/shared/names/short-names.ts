import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { nameWords, spellings, type ShortNames } from "./name-variants.js";

const listSchema = z.record(z.string().min(1), z.array(z.string().min(1)));

const key = (name: string) => nameWords(name).join("");

/**
 * Looks names up in both directions: Robert gives Bob, and Bob gives Robert.
 * Punctuation makes no difference: "K.C.", "K. C." and "KC" are one name.
 */
export function shortNamesFrom(
  list: Readonly<Record<string, readonly string[]>>,
): ShortNames {
  const names = new Map<string, Set<string>>();
  const add = (from: string, to: string) => {
    const known = names.get(key(from)) ?? new Set();
    for (const spelling of spellings(to)) known.add(spelling);
    names.set(key(from), known);
  };
  for (const [full, shorts] of Object.entries(list))
    for (const short of shorts) {
      add(full, short);
      add(short, full);
    }
  return (first) => names.get(key(first)) ?? [];
}

/** The list in `short-names.yaml`. */
export function loadShortNames(): ShortNames {
  return shortNamesFrom(
    listSchema.parse(
      parse(
        readFileSync(new URL("./short-names.yaml", import.meta.url), "utf8"),
      ),
    ),
  );
}
