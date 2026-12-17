import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { parseDocument, stringify } from "yaml";
import {
  readYamlDocumentFile,
  withPreReadYamlDocumentFile,
  writeYamlDocumentFile,
} from "../../../src/shared/io/internal/yaml-document.js";

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), "yaml-document-"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

// Large enough (over 5000 nodes and 256 KiB of text) to be parsed and
// serialized on a worker thread, with shared references, dates as text, and
// strings that look like other YAML scalars.
function largeValue() {
  const shared = { reused: ["a", "b"] };
  return {
    apiVersion: "policeconduct.org/intake/v1alpha1",
    kind: "DatabaseMutations",
    metadata: { name: "large", namespace: "test/namespace" },
    spec: {
      mutations: Array.from({ length: 6000 }, (_, index) => ({
        kind: "PersonnelCreate",
        name: `id-${index}`,
        spec: {
          date: "2015-04-22",
          number: index,
          numberText: String(index),
          yes: "yes",
          empty: null,
          multiline: `line one ${index}\nline two`,
          ...(index < 3 ? { shared } : {}),
        },
      })),
    },
  };
}

it("writes the same text as the in-thread serializer for a large document", async () => {
  const value = largeValue();
  const filePath = path.join(directory, "large.yaml");

  const contents = await writeYamlDocumentFile(filePath, value);

  expect(contents).toBe(stringify(value, { aliasDuplicateObjects: false }));
  expect(await readFile(filePath, "utf8")).toBe(contents);
});

it.each([
  ["a small document", 10],
  ["a large document", 6000],
])(
  "writes an object shared by many records in full, so %s reads back",
  async (_size, count) => {
    const label = { text: "Adverse Action", tone: "warning" };
    const value = {
      records: Object.fromEntries(
        Array.from({ length: count }, (_, index) => [
          `record-${index}`,
          { labels: [label] },
        ]),
      ),
    };
    const filePath = path.join(directory, "shared.yaml");

    const contents = await writeYamlDocumentFile(filePath, value);

    expect(contents).not.toMatch(/[&*]a\d/);
    expect((await readYamlDocumentFile(filePath, "Shared")).document).toEqual(
      value,
    );
  },
);

it("reads the same document as the in-thread parser for a large file", async () => {
  const filePath = path.join(directory, "large.yaml");
  const text = stringify(largeValue());
  expect(text.length).toBeGreaterThan(256 * 1024);
  await writeFile(filePath, text);

  const { contents, document } = await readYamlDocumentFile(filePath, "Large");

  expect(contents).toBe(text);
  expect(document).toEqual(
    parseDocument(text, { uniqueKeys: false, prettyErrors: false }).toJSON(),
  );
});

it("reads large files concurrently, each to its own document", async () => {
  const large = largeValue();
  const text = stringify(large);
  const files = await Promise.all(
    [0, 1, 2, 3].map(async (index) => {
      const filePath = path.join(directory, `large-${index}.yaml`);
      const name = `large-${index}`;
      const value = { ...large, metadata: { ...large.metadata, name } };
      await writeFile(
        filePath,
        text.replace("name: large\n", `name: ${name}\n`),
      );
      return { filePath, value };
    }),
  );

  const documents = await Promise.all(
    files.map(({ filePath }) => readYamlDocumentFile(filePath, "Large")),
  );

  documents.forEach(({ document }, index) =>
    expect(document).toEqual(files[index]!.value),
  );
});

it("names the file and the parser error when a large file is malformed", async () => {
  const filePath = path.join(directory, "malformed.yaml");
  await writeFile(filePath, `${stringify(largeValue())}\nbroken: [\n`);

  await expect(readYamlDocumentFile(filePath, "Large")).rejects.toThrow(
    new RegExp(
      `^Large YAML is malformed: ${filePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: .+`,
    ),
  );
});

it("serves the file a caller already read, for that path only", async () => {
  const filePath = path.join(directory, "pre-read.yaml");
  const otherPath = path.join(directory, "other.yaml");
  await writeFile(otherPath, "a: 2\n");
  const file = { contents: "a: 1\n", document: { a: 1 } };

  // The path does not exist: the served file is the only source.
  await withPreReadYamlDocumentFile(filePath, file, async () => {
    expect(await readYamlDocumentFile(filePath, "Test")).toBe(file);
    expect((await readYamlDocumentFile(otherPath, "Test")).document).toEqual({
      a: 2,
    });
  });
  await expect(readYamlDocumentFile(filePath, "Test")).rejects.toThrow(
    `Test is not readable: ${filePath}`,
  );
});
