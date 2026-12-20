import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import type { ShortNames } from "./name-variants.js";

const listSchema = z.record(z.string().min(1), z.array(z.string().min(1)));

/** Looks names up in both directions: Robert gives Bob, and Bob gives Robert. */
export function shortNamesFrom(
  list: Readonly<Record<string, readonly string[]>>,
): ShortNames {
  const names = new Map<string, Set<string>>();
  const add = (from: string, to: string) => {
    const known = names.get(from);
    if (known === undefined) names.set(from, new Set([to]));
    else known.add(to);
  };
  for (const [full, shorts] of Object.entries(list))
    for (const short of shorts) {
      add(full, short);
      add(short, full);
    }
  return (first) => names.get(first) ?? [];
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
