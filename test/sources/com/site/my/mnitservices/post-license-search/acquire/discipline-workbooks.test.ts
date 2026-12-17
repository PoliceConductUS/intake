import { describe, it, expect } from "vitest";
import {
  parseDisciplineRows,
  parseHistoryRows,
} from "../../../../../../../../sources/com/site/my/mnitservices/post-license-search/acquire/discipline-workbooks.js";

describe("discipline workbook rows", () => {
  it("preserves numeric license identity and row provenance, excluding total", () => {
    expect(
      parseDisciplineRows([
        {
          sourceRow: 2,
          values: ["A Person", 123, "Revoked", "1/1/2020", true],
        },
        { sourceRow: 3, values: ["Total", null, null, null, 1] },
      ]),
    ).toEqual([
      { licenseNumber: "123", name: "A Person", sourceRow: 2, history: [] },
    ]);
  });
  it("rejects repeated license rows", () =>
    expect(() =>
      parseDisciplineRows([
        { sourceRow: 2, values: ["A", 123, "Revoked", "1/1/2000", true] },
        { sourceRow: 3, values: ["B", 123, "Revoked", "1/1/2000", true] },
      ]),
    ).toThrow(/duplicate/i));
  it("carries grouped history licenses and resets at subtotals", () => {
    const rows = [
      {
        sourceRow: 2,
        values: [
          null,
          "123",
          null,
          "Person",
          "A",
          "First",
          "Terminated",
          "1/2/2000",
          "Former",
          "3/4/2001",
        ],
      },
      {
        sourceRow: 3,
        values: [
          null,
          null,
          null,
          "Person",
          "A",
          "Second",
          "Terminated",
          "5/6/2002",
          "Former",
          "7/8/2003",
        ],
      },
      { sourceRow: 4, values: [null, "Subtotal"] },
      {
        sourceRow: 5,
        values: [
          null,
          "999",
          null,
          "Other",
          "B",
          "Other",
          "Terminated",
          "1/1/2000",
          "Former",
          "1/1/2001",
        ],
      },
    ];
    expect(parseHistoryRows(rows, new Set(["123"]))).toEqual(
      new Map([
        [
          "123",
          [
            {
              sourceRow: 2,
              agencyName: "First",
              startDate: "2000-01-02",
              endDate: "2001-03-04",
            },
            {
              sourceRow: 3,
              agencyName: "Second",
              startDate: "2002-05-06",
              endDate: "2003-07-08",
            },
          ],
        ],
      ]),
    );
    expect(() =>
      parseHistoryRows([...rows.slice(0, 3), rows[1]], new Set(["123"])),
    ).toThrow(/license/i);
  });
  it("rejects missing history dates", () =>
    expect(() =>
      parseHistoryRows(
        [
          {
            sourceRow: 2,
            values: [
              null,
              "123",
              null,
              "Person",
              "A",
              "First",
              "Terminated",
              null,
              "Former",
              "3/4/2001",
            ],
          },
        ],
        new Set(["123"]),
      ),
    ).toThrow(/date/i));
});

// Parses the three supplied workbooks; under the full parallel suite this
// takes over the default 5 s, alone under 1 s.
it("reads all 571 supplied discipline licenses and their 153 former employment rows", async () => {
  const { readDisciplineWorkbooks } =
    await import("../../../../../../../../sources/com/site/my/mnitservices/post-license-search/acquire/discipline-workbooks.js");
  const people = await readDisciplineWorkbooks(
    new URL(
      "../../../../../../../../sources/com/site/my/mnitservices/post-license-search",
      import.meta.url,
    ).pathname,
  );
  expect(people).toHaveLength(571);
  expect(new Set(people.map((person) => person.licenseNumber)).size).toBe(571);
  expect(
    people.reduce((count, person) => count + person.history.length, 0),
  ).toBe(153);
}, 30_000);

it("rejects discipline rows without an affirmative source flag", () => {
  for (const flag of [undefined, false, "true"])
    expect(() =>
      parseDisciplineRows([
        { sourceRow: 2, values: ["A", 123, "Revoked", "1/1/2000", flag] },
      ]),
    ).toThrow(/disciplin/i);
});

it("rejects changed workbook column headers before reading source rows", async () => {
  const { validateWorkbookHeader } =
    await import("../../../../../../../../sources/com/site/my/mnitservices/post-license-search/acquire/discipline-workbooks.js");
  expect(() =>
    validateWorkbookHeader(["Licensee Full Name", "WRONG COLUMN"], {
      0: "Licensee Full Name",
      1: "License - POST: Number",
    }),
  ).toThrow(/header/);
});

it("resolves shared-string placeholders and fails on one it cannot resolve", async () => {
  const { resolveSharedStrings } =
    await import("../../../../../../../../sources/com/site/my/mnitservices/post-license-search/acquire/discipline-workbooks.js");
  const resolved = resolveSharedStrings(
    [{ sharedString: 1 }, 123, { sharedString: 0 }, { sharedString: 2 }],
    [null, "Licensee Full Name", { richText: [{ text: "Rich" }] }],
    1,
  );
  expect(resolved).toEqual([
    "Licensee Full Name",
    123,
    undefined,
    { richText: [{ text: "Rich" }] },
  ]);
  expect(2 in resolved).toBe(false);
  expect(() =>
    resolveSharedStrings(["Licensee Full Name", { sharedString: 5 }], ["a"], 1),
  ).toThrow("Unresolved shared string 5 at workbook row 1, column 2");
});

it("resolves shared strings when the worksheet is stored before them", async () => {
  const ExcelJS = (await import("exceljs")).default;
  const { mkdtemp, readFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { readRows } =
    await import("../../../../../../../../sources/com/site/my/mnitservices/post-license-search/acquire/discipline-workbooks.js");
  const directory = await mkdtemp(path.join(tmpdir(), "discipline-workbook-"));
  try {
    const file = path.join(directory, "order.xlsx");
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Sheet1");
    sheet.addRow(["Licensee Full Name", "License - POST: Number"]);
    for (let row = 0; row < 2000; row += 1)
      sheet.addRow([`Person ${row}`, `${10000 + row}`]);
    await workbook.xlsx.writeFile(file);
    const bytes = (await readFile(file)).toString("latin1");
    expect(bytes.indexOf("xl/worksheets/sheet1.xml")).toBeLessThan(
      bytes.indexOf("xl/sharedStrings.xml"),
    );
    const reads = await Promise.all(
      Array.from({ length: 20 }, () =>
        readRows(file, {
          0: "Licensee Full Name",
          1: "License - POST: Number",
        }),
      ),
    );
    for (const rows of reads) {
      expect(rows).toHaveLength(2000);
      expect(rows[0]).toEqual({ sourceRow: 2, values: ["Person 0", "10000"] });
      expect(rows[1999]).toEqual({
        sourceRow: 2001,
        values: ["Person 1999", "11999"],
      });
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
