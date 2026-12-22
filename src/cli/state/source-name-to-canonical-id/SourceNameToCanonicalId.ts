import path from "node:path";
import { readFile } from "node:fs/promises";
import { stringify } from "yaml";
import { z } from "zod";
import { ledgerRecordPath } from "./ledger-record-path.js";
import { INTAKE_API_VERSION } from "../../../shared/io/import-types.js";
import { firstIssuePath, yamlDigest } from "../../../shared/io/resource.js";
import {
  readYamlDocumentFile,
  writeYamlDocumentFile,
} from "../../../shared/io/internal/yaml-document.js";

type EnvelopeReadRef =
  | { path: string; kind?: string; sha256?: string }
  | { ref: { path: string; kind?: string; sha256?: string } };

type EnvelopeReadOptions = {
  expectedNamespace?: string;
  relativeTo?: string;
};

function refValue(pathOrRef: string | EnvelopeReadRef): {
  path: string;
  kind?: string;
  sha256?: string;
} {
  if (typeof pathOrRef === "string") {
    return { path: pathOrRef };
  }
  if ("ref" in pathOrRef) {
    return pathOrRef.ref;
  }
  return pathOrRef;
}

function resolveReadPath(
  pathOrRef: string | EnvelopeReadRef,
  options: EnvelopeReadOptions,
): { filePath: string; kind?: string; sha256?: string } {
  const ref = refValue(pathOrRef);
  if (typeof pathOrRef === "string" || path.isAbsolute(ref.path)) {
    return { ...ref, filePath: ref.path };
  }
  if (
    options.relativeTo === undefined ||
    options.relativeTo.trim().length === 0
  ) {
    throw new Error(
      `Relative ${ref.kind ?? "SourceNameToCanonicalId"} ref requires relativeTo.`,
    );
  }

  const baseDirectory = path.dirname(options.relativeTo);
  const resolvedPath = path.resolve(baseDirectory, ref.path);
  const relativePath = path.relative(baseDirectory, resolvedPath);
  if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    throw new Error(
      `${ref.kind ?? "SourceNameToCanonicalId"} ref.path escapes its directory: ${ref.path}`,
    );
  }
  return { ...ref, filePath: resolvedPath };
}

export const specSchema = z
  .object({
    kind: z.string().trim().min(1),
    canonicalId: z.string().trim().min(1),
  })
  .strict();

export const schema = z
  .object({
    apiVersion: z.literal(INTAKE_API_VERSION),
    kind: z.literal("SourceNameToCanonicalId"),
    metadata: z
      .object({
        name: z.string().trim().min(1),
        namespace: z.string().trim().min(1),
        labels: z.record(z.string(), z.string()).optional(),
        annotations: z.record(z.string(), z.string()).optional(),
      })
      .strict(),
    spec: specSchema,
  })
  .strict();

export type SourceNameToCanonicalIdEnvelope = z.infer<typeof schema>;
export type SourceNameToCanonicalIdInput = Omit<
  SourceNameToCanonicalIdEnvelope,
  "apiVersion" | "kind"
>;

function parseSourceNameToCanonicalId(
  value: unknown,
): SourceNameToCanonicalIdEnvelope {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(
      `SourceNameToCanonicalId is malformed at ${firstIssuePath(result.error)}.`,
    );
  }
  return result.data;
}

function newSourceNameToCanonicalId(
  input: SourceNameToCanonicalIdInput,
): SourceNameToCanonicalIdEnvelope {
  return parseSourceNameToCanonicalId({
    apiVersion: INTAKE_API_VERSION,
    kind: "SourceNameToCanonicalId",
    ...input,
  });
}

async function readSourceNameToCanonicalId(
  pathOrRef: string | EnvelopeReadRef,
  options: EnvelopeReadOptions = {},
): Promise<SourceNameToCanonicalIdEnvelope> {
  const ref = resolveReadPath(pathOrRef, options);
  if (ref.kind !== undefined && ref.kind !== "SourceNameToCanonicalId") {
    throw new Error(
      `SourceNameToCanonicalId ref.kind ${ref.kind} does not match expected kind SourceNameToCanonicalId: ${ref.filePath}`,
    );
  }
  const { contents, document } = await readYamlDocumentFile(
    ref.filePath,
    "SourceNameToCanonicalId",
  );
  if (ref.sha256 !== undefined && yamlDigest(contents) !== ref.sha256) {
    throw new Error(`SourceNameToCanonicalId sha256 mismatch: ${ref.filePath}`);
  }
  const envelope = parseSourceNameToCanonicalId(document);
  if (
    options.expectedNamespace !== undefined &&
    envelope.metadata.namespace !== options.expectedNamespace
  ) {
    throw new Error(
      `SourceNameToCanonicalId namespace ${envelope.metadata.namespace} does not match expected namespace ${options.expectedNamespace}: ${ref.filePath}`,
    );
  }
  return envelope;
}

async function writeSourceNameToCanonicalId(
  directory: string,
  envelope: SourceNameToCanonicalIdEnvelope,
): Promise<{ path: string }> {
  const parsed = parseSourceNameToCanonicalId(envelope);
  const filePath = await ledgerRecordPath(
    directory,
    parsed.metadata.name,
    parsed.kind,
  );
  await writeYamlDocumentFile(filePath, parsed);
  return { path: filePath };
}

// A ledger lookup reads one record file per source key, millions of them for a
// large source (ADR 0023), so it does not parse YAML. It reads the record in the
// layout writeSourceNameToCanonicalId produces and rejects every other text: the
// file must equal, byte for byte, what the writer produces for the values found
// in it, so those are exactly the values a YAML parse would give.
const PLAIN_SCALAR = /^[A-Za-z_][A-Za-z0-9_.\/-]*$/;
const NON_STRING_PLAIN =
  /^(?:null|Null|NULL|true|True|TRUE|false|False|FALSE)$/;

function isPlainScalar(value: string): boolean {
  return PLAIN_SCALAR.test(value) && !NON_STRING_PLAIN.test(value);
}

type RecordValues = {
  name: string;
  namespace: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  kind: string;
  canonicalId: string;
};

/** The record text writeSourceNameToCanonicalId produces for these values. */
export function sourceNameToCanonicalIdText(values: RecordValues): string {
  const { name, namespace, labels, annotations, kind, canonicalId } = values;
  if (
    labels === undefined &&
    annotations === undefined &&
    [name, namespace, kind, canonicalId].every(isPlainScalar)
  ) {
    return `apiVersion: ${INTAKE_API_VERSION}
kind: SourceNameToCanonicalId
metadata:
  name: ${name}
  namespace: ${namespace}
spec:
  kind: ${kind}
  canonicalId: ${canonicalId}
`;
  }
  return stringify({
    apiVersion: INTAKE_API_VERSION,
    kind: "SourceNameToCanonicalId",
    metadata: {
      name,
      namespace,
      ...(labels === undefined ? {} : { labels }),
      ...(annotations === undefined ? {} : { annotations }),
    },
    spec: { kind, canonicalId },
  });
}

const YAML_ESCAPES: Record<string, string> = {
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  "\t": "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\x85",
  _: "\xa0",
  L: "\u2028",
  P: "\u2029",
};
const YAML_HEX_ESCAPE_DIGITS: Record<string, number> = { x: 2, u: 4, U: 8 };

// The text of a quoted scalar (without its quotes) as YAML reads it: a line
// break folds to one space, a run of blank lines to that many newlines, and the
// whitespace around a break is dropped. Double-quoted text also decodes
// backslash escapes, where `\` before a break joins the lines with no space.
function foldQuoted(body: string, escapes: boolean): string | undefined {
  let out = "";
  let kept = 0; // out[0..kept) is escaped text that whitespace trimming keeps
  let index = 0;
  while (index < body.length) {
    const char = body[index]!;
    if (char === "\n") {
      out = out.slice(0, Math.max(kept, out.replace(/[ \t]+$/, "").length));
      let breaks = 0;
      while (
        body[index] === "\n" ||
        body[index] === " " ||
        body[index] === "\t"
      ) {
        if (body[index] === "\n") breaks += 1;
        index += 1;
      }
      out += breaks === 1 ? " " : "\n".repeat(breaks - 1);
      continue;
    }
    if (!escapes) {
      if (char === "'") {
        if (body[index + 1] !== "'") return undefined;
        index += 1;
      }
      out += char;
      index += 1;
      continue;
    }
    if (char === '"') return undefined;
    if (char !== "\\") {
      out += char;
      index += 1;
      continue;
    }
    const next = body[index + 1];
    if (next === "\n") {
      index += 2;
      while (body[index] === " " || body[index] === "\t") index += 1;
      continue;
    }
    const digits =
      next === undefined ? undefined : YAML_HEX_ESCAPE_DIGITS[next];
    if (digits !== undefined) {
      const hex = body.slice(index + 2, index + 2 + digits);
      if (hex.length !== digits || !/^[0-9a-fA-F]+$/.test(hex))
        return undefined;
      const code = Number.parseInt(hex, 16);
      if (code > 0x10ffff) return undefined;
      out += String.fromCodePoint(code);
      index += 2 + digits;
    } else {
      const decoded = next === undefined ? undefined : YAML_ESCAPES[next];
      if (decoded === undefined) return undefined;
      out += decoded;
      index += 2;
    }
    kept = out.length;
  }
  return out;
}

// One scalar as the writer emits it: plain, double-quoted, single-quoted, or a
// literal block (a multi-line name). A long plain scalar is folded onto
// continuation lines indented past its key.
function scalarValue(text: string, indent: string): string | undefined {
  const literal = /^\|\d?([-+]?)\n/.exec(text);
  if (literal !== null) {
    const lines: string[] = [];
    for (const line of text.slice(literal[0].length).split("\n")) {
      if (line.startsWith(indent)) lines.push(line.slice(indent.length));
      else if (line === "") lines.push("");
      else return undefined;
    }
    // `-` strips the final line break; no marker and `+` keep one (the lines
    // past it are the trailing blank lines `+` keeps).
    return literal[1] === "-" ? lines.join("\n") : `${lines.join("\n")}\n`;
  }
  if (text.startsWith('"')) {
    return text.length >= 2 && text.endsWith('"')
      ? foldQuoted(text.slice(1, -1), true)
      : undefined;
  }
  if (text.startsWith("'")) {
    return text.length >= 2 && text.endsWith("'")
      ? foldQuoted(text.slice(1, -1), false)
      : undefined;
  }
  return text.replaceAll(`\n${indent}`, " ");
}

// A labels or annotations map: one `key: value` entry per line, four spaces in.
function mapValue(
  block: string | undefined,
): Record<string, string> | undefined | null {
  if (block === undefined) return undefined;
  const entries: [string, string][] = [];
  for (const entry of block.split(/\n(?=    \S)/)) {
    const match = /^    ([^\s:'"][^:\n]*): ([^]+)$/.exec(entry);
    const value = match === null ? undefined : scalarValue(match[2]!, "      ");
    if (match === null || value === undefined) return null;
    entries.push([match[1]!, value]);
  }
  return Object.fromEntries(entries);
}

// A scalar's first line, then continuation lines indented past its key; a
// literal block also holds empty lines.
const SCALAR = (indent: string) => `([^\\n]+(?:\\n(?:${indent}[^\\n]*)?)*)`;
const MAP_BLOCK = "((?:    [^\\n]+\\n(?:(?:      [^\\n]*)?\\n)*)+)";
const RECORD_LAYOUT = new RegExp(
  `^apiVersion: ${INTAKE_API_VERSION.replaceAll(".", "\\.")}\\n` +
    "kind: SourceNameToCanonicalId\\n" +
    "metadata:\\n" +
    `  name: ${SCALAR("    ")}\\n` +
    `  namespace: ([^\\n]+)\\n` +
    `(?:  labels:\\n${MAP_BLOCK})?` +
    `(?:  annotations:\\n${MAP_BLOCK})?` +
    "spec:\\n" +
    "  kind: ([^\\n]+)\\n" +
    "  canonicalId: ([^\\n]+)\\n$",
);

function recordValues(contents: string): RecordValues | undefined {
  const layout = RECORD_LAYOUT.exec(contents);
  if (layout === null) return undefined;
  const [, nameText, namespaceText, labelsText, annotationsText] = layout;
  const name = scalarValue(nameText!, "    ");
  const namespace = scalarValue(namespaceText!, "");
  const kind = scalarValue(layout[5]!, "");
  const canonicalId = scalarValue(layout[6]!, "");
  const labels = mapValue(labelsText?.replace(/\n$/, ""));
  const annotations = mapValue(annotationsText?.replace(/\n$/, ""));
  if (
    name === undefined ||
    namespace === undefined ||
    kind === undefined ||
    canonicalId === undefined ||
    labels === null ||
    annotations === null ||
    [name, namespace, kind, canonicalId].some(
      (value) => value.trim() !== value || value.length === 0,
    )
  )
    return undefined;
  const values: RecordValues = { name, namespace, kind, canonicalId };
  if (labels !== undefined) values.labels = labels;
  if (annotations !== undefined) values.annotations = annotations;
  return sourceNameToCanonicalIdText(values) === contents ? values : undefined;
}

/**
 * The canonical id a ledger record holds, read in its writer's layout. Fails
 * when the file is any other text, or holds another namespace or kind.
 */
/** The canonical id a record holds, or `undefined` when no record file exists. */
async function readSourceNameToCanonicalIdRecord(
  filePath: string,
  expected: { namespace: string; kind: string },
): Promise<string | undefined> {
  let contents;
  try {
    contents = await readFile(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return undefined;
    if (code === "EISDIR") {
      throw new Error(
        `SourceNameToCanonicalId path is not a file: ${filePath}`,
      );
    }
    throw new Error(`SourceNameToCanonicalId is not readable: ${filePath}`);
  }
  const values = recordValues(contents);
  if (values === undefined) {
    throw new Error(
      `SourceNameToCanonicalId does not have the layout its writer produces: ${filePath}`,
    );
  }
  if (values.namespace !== expected.namespace) {
    throw new Error(
      `SourceNameToCanonicalId namespace ${values.namespace} does not match expected namespace ${expected.namespace}: ${filePath}`,
    );
  }
  if (values.kind !== expected.kind) {
    throw new Error(
      `SourceNameToCanonicalId kind ${values.kind} does not match expected kind ${expected.kind}: ${filePath}`,
    );
  }
  return values.canonicalId;
}

export const SourceNameToCanonicalId = {
  kind: "SourceNameToCanonicalId",
  schema,
  new: newSourceNameToCanonicalId,
  read: readSourceNameToCanonicalId,
  readRecord: readSourceNameToCanonicalIdRecord,
  write: writeSourceNameToCanonicalId,
};
