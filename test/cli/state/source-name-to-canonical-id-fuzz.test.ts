import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vitest";
import {
  createSourceNameToCanonicalIdLedger,
  resolveSourceNameToCanonicalIdPath,
} from "../../../src/cli/state/source-name-to-canonical-id/index.js";
import { SourceNameToCanonicalId } from "../../../src/cli/state/source-name-to-canonical-id/SourceNameToCanonicalId.js";

// Seeded, so a failure reproduces.
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "a",
  "b",
  "word",
  "Oregon,",
  "x y z",
  " ",
  "  ",
  "    ",
  "\t",
  "\r",
  "\u2028",
  "\u0085",
  "\n",
  "\n",
  "\n\n",
  "\n  ",
  "\n    ",
  ":",
  ": ",
  "- ",
  "'",
  '"',
  "\\",
  "#",
  " #",
  "@",
  "é",
  "|",
  ">",
  "&",
  "*",
  "!",
  "%",
  "{",
  "[",
  "?",
  "1",
  "true",
  "null",
];

function sample(next: () => number, maxPieces: number): string {
  let text = "";
  const count = 1 + Math.floor(next() * maxPieces);
  for (let index = 0; index < count; index += 1) {
    text += PIECES[Math.floor(next() * PIECES.length)]!;
  }
  return text;
}

test("reads every record the writer produces for generated names and annotation values", async () => {
  const next = random(20261209);
  const namespace = "gov/texas/tcole";
  const rootDir = await mkdtemp(path.join(tmpdir(), "intake-mappings-fuzz-"));
  const directory = path.join(
    resolveSourceNameToCanonicalIdPath(namespace, { rootDir }),
    "Agency",
  );
  const failures: string[] = [];
  let checked = 0;
  for (let index = 0; index < 2500; index += 1) {
    const name = sample(next, index % 2 === 0 ? 6 : 14);
    if (name.trim().length === 0) continue;
    const annotated = index % 3 === 0;
    const written = SourceNameToCanonicalId.new({
      metadata: {
        name,
        namespace,
        ...(annotated
          ? {
              annotations: {
                "identity-correction/reason": sample(next, 30),
              },
            }
          : {}),
      },
      spec: { kind: "Agency", canonicalId: `id-${index}` },
    });
    await SourceNameToCanonicalId.write(directory, written);
    checked += 1;
    // Generated names repeat and each write replaces the record. A ledger
    // caches what it read for its one command (ADR 0023), so every read here
    // is a new command's first read of the file.
    const ledger = createSourceNameToCanonicalIdLedger({ rootDir });
    try {
      expect(
        await ledger.read(namespace, "Agency", written.metadata.name),
      ).toBe(`id-${index}`);
    } catch {
      failures.push(JSON.stringify(written.metadata));
    }
  }
  expect(checked).toBeGreaterThan(2000);
  expect(failures.slice(0, 5)).toEqual([]);
}, 30_000);
