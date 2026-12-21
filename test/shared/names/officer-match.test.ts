import { describe, expect, it } from "vitest";
import {
  compareFit,
  createOfficerMatcher,
  type PersonName,
} from "../../../src/shared/names/officer-match.js";
import { shortNamesFrom } from "../../../src/shared/names/short-names.js";

const matcher = createOfficerMatcher(
  shortNamesFrom({
    robert: ["bob", "bobby", "robby"],
    bob: ["bobby"],
    steven: ["steve"],
    joseph: ["joe"],
    kasey: ["k.c."],
  }),
);
// "First|Middle|Last|Suffix"
const officer = (written: string) => {
  const [first = "", middle = "", last = "", suffix = ""] = written.split("|");
  return {
    written,
    name: { first, middle: middle || null, last, suffix: suffix || null },
  };
};

/** The officer, the reason or "ai", without and with the names AI returns. */
function match(text: string, officers: string[], names?: string[]) {
  const read = matcher.readText(text, officers.map(officer));
  if ("reason" in read) return [read.reason];
  const people =
    "names" in read ? read.names : names?.map((name) => matcher.readName(name));
  if (people === undefined) return ["ai"];
  return people.map((person) =>
    "reason" in person ? person.reason : first(person, read.candidates),
  );
}
const first = (
  person: PersonName,
  candidates: readonly ReturnType<typeof officer>[],
) => matcher.fitting(person, candidates)[0]?.officer.written ?? "no-officer";

describe("a text that is only a name", () => {
  it.each([
    ["Sgt.  Steve Hall", "Steven|P|Hall"],
    ["Emanuel Preston Gibson", "Emanuel||Gibson"],
    ["Jeffrey Wayne Cotton", "Jeffrey|W|Cotton"],
    ["Bob J Smith", "Robert|James|Smith"],
    ["Robert Smith", "Robert|James|Smith"],
    ["R. SMITH #4412", "Robert|James|Smith"],
    ["J. Noe Diaz", "Jose|N|Diaz"],
    ["M Cantu", "Melissa|Patricia|Cantu"],
    ["Smith, Robert A.", "Robert|A|Smith"],
    ["Smith, Sgt. John", "John||Smith"],
    ["Smith, Defendant John", "John||Smith"],
    ["Officer Smith, Robert", "Robert|James|Smith"],
    ["Maria Garcia-Lopez", "Maria||Garcia Lopez"],
    ["Maria Garcia Lopez", "Maria||Garcia-Lopez"],
    ["Juan Garcia Lopez", "Juan||Lopez"],
    ["John McCann", "John||Mc Cann"],
    ["John Mc Cann Jr.", "John||McCann"],
    ["McCann, John", "John||Mc Cann"],
    ["Mc Cann, John", "John||McCann"],
    ["Sgt. T. O'Rourke #12", "Timothy|J|O Rourke"],
    ["Tim O Rourke", "Tim||O'Rourke"],
    ["Ana Delarosa", "Ana||De la Rosa"],
    ["Ana De La Rosa", "Ana||DeLaRosa"],
    ["Ana Dela D Cruz", "Ana||De La D Cruz"],
    ["José Muñoz", "Jose||Munoz"],
    ["Pat O'Brien", "Pat||OBrien"],
    ["Mary Ann Smith", "Mary Ann||Smith"],
    ["Mary L Smith", "Mary|Lee Ann|Smith"],
    ["Mary Lee Ann Smith", "Mary|Lee Ann|Smith"],
    ["K.C. Smith", "Kasey||Smith"],
    ["K. C. Smith", "Kasey||Smith"],
    ["KC Smith", "Kasey||Smith"],
    ["Kasey Smith", "K.C.||Smith"],
    ["John Smith, Sergeant", "John||Smith"],
    ["Sergeant, John Smith", "John||Smith"],
    ["John Smith, individually", "John||Smith"],
    ["John Smith, Jr.", "John||Smith|Jr."],
    ["John Smith, Jr.", "John||Smith"],
    ["John Smith", "John||Smith|Sr."],
    // A stored suffix the matcher does not know (F) does not stop a fit, even
    // when the text has a suffix of its own.
    ["John Smith III", "John||Smith|F"],
    ["John Smith", "John||Smith Jr"],
    ["Smith, John V", "John|Victor|Smith"],
    ["JOHN V SMITH", "John|Victor|Smith"],
    ["Robert Roe", "Robert||Roe"],
  ])("%s is %s", (text, stored) => {
    expect(match(text, [stored])).toEqual([stored]);
  });

  it("gives the name as the text spells it, first name first", () => {
    const name = (text: string, stored: string) => {
      const read = matcher.readText(text, [officer(stored)]);
      return "names" in read ? read.names[0]!.shown : undefined;
    };
    expect(name("Garcia-López, Sgt. J.E., Jr.", "Jose|E|Garcia Lopez")).toBe(
      "J.E. Garcia-López Jr.",
    );
    expect(name("Smith, John Q Jr.", "John||Smith")).toBe("John Q Smith Jr.");
    expect(name("Officer  John   SMITH III #12", "John||Smith")).toBe(
      "John SMITH III",
    );
  });

  it("compares every candidate with a plain name, and puts the closest fit first", () => {
    expect(match("John Adam Smith", ["J||Smith", "John||Smith"])).toEqual([
      "John||Smith",
    ]);
  });

  it("gives two officers who fit equally in the order they came", () => {
    const read = matcher.readText("Bob Smith", [
      officer("Robert||Smith"),
      officer("Bobby||Smith"),
    ]);
    if (!("names" in read)) throw new Error("not a plain name");
    const [one, two] = matcher.fitting(read.names[0]!, read.candidates);
    expect([one!.officer.written, two!.officer.written]).toEqual([
      "Robert||Smith",
      "Bobby||Smith",
    ]);
    expect(compareFit(one!.fit, two!.fit)).toBe(0);
  });

  it("uses only pairs of short names that are in the list", () => {
    expect(match("Bob Smith", ["Bobby||Smith", "Robby||Smith"])).toEqual([
      "Bobby||Smith",
    ]);
  });

  it("reads a letter before the last name as a middle initial", () => {
    expect(match("John P Rice", ["John||Price"])).toEqual(["no-officer"]);
    expect(match("John P Rice", ["John||Price", "John||Rice"])).toEqual([
      "John||Rice",
    ]);
  });

  it.each([
    "Robert Smith Stewart, Jr.",
    "Robert Smith Stewart 3rd",
    "Robert Smith Stewart Jr.",
    "Robert Smith Stewart",
  ])("%s is not Robert Smith", (text) => {
    expect(match(text, ["Robert||Smith"], ["Robert Smith Stewart"])).toEqual([
      "no-officer",
    ]);
  });

  it.each(["Senior", "3rd", "F"])("ignores the stored suffix %s", (suffix) => {
    const stored = `John||Smith|${suffix}`;
    expect(match("John Smith Jr.", [stored])).toEqual([stored]);
  });

  it("is not stopped by an officer who does not fit", () => {
    expect(
      match("Robert J Smith", ["Robert|J|Smith", "Robert|T|Smith"]),
    ).toEqual(["Robert|J|Smith"]);
  });

  it.each([
    "John Smith, Sr.",
    "Smith, John, Sr.",
    "Smith Sr., John",
    "JOHN SR. SMITH",
    "John Smith Senior",
    "John Smith, Senior",
    "Smith, John Senior",
    "Smith Senior, John",
    "John Smith Senior, Sergeant",
    "John Smith 3rd",
    "John Smith V",
    "Smith V, John",
    "Smith, John, V",
  ])("%s is not John Smith Jr", (text) => {
    expect(match(text, ["John||Smith|Jr"], ["John Smith Sr"])).toEqual([
      "no-officer",
    ]);
    expect(match(text, ["John||Smith"])).toEqual(["John||Smith"]);
  });
});

describe("the order of officers who fit (design decision 23.1)", () => {
  it.each([
    [
      "first name as written before an initial",
      "James Taylor",
      ["J||Taylor", "James|I|Taylor"],
      "James|I|Taylor",
    ],
    [
      "first name as written before a short name",
      "Bob Smith",
      ["Robert||Smith", "Bob||Smith"],
      "Bob||Smith",
    ],
    [
      "a short name before an initial",
      "Bob Smith",
      ["B||Smith", "Robert||Smith"],
      "Robert||Smith",
    ],
    [
      "middle name as written before an initial",
      "John Adam Smith",
      ["John|A|Smith", "John|Adam|Smith"],
      "John|Adam|Smith",
    ],
    [
      "a middle initial before no middle name",
      "John A Smith",
      ["John||Smith", "John|Adam|Smith"],
      "John|Adam|Smith",
    ],
    [
      "the same suffix before none",
      "John Smith Jr",
      ["John||Smith", "John||Smith|Jr"],
      "John||Smith|Jr",
    ],
    [
      "no suffix before one on one side",
      "John Smith",
      ["John||Smith|Sr", "John||Smith"],
      "John||Smith",
    ],
    [
      "the first name before the middle name",
      "John A Smith",
      ["J|Adam|Smith", "John||Smith"],
      "John||Smith",
    ],
  ])("%s", (_rule, text, stored, expected) => {
    expect(match(text, stored)).toEqual([expected]);
    expect(match(text, [...stored].reverse())).toEqual([expected]);
  });
});

describe("words left out (the closed list)", () => {
  it.each(
    (
      "officer officers ofc ofcr off sgt sergeant lt lieutenant capt captain cpt " +
      "chief deputy deputies dep det detective cpl corporal sheriff constable " +
      "trooper agent special investigator inspector commander patrol police " +
      "reserve senior assistant asst dr mr mrs ms jailer the individual " +
      "individually badge fnu official capacity honorable judge defendant interim " +
      "former warden"
    ).split(" "),
  )("leaves out %s before a name", (word) => {
    expect(match(`${word} John Smith`, ["John||Smith"])).toEqual([
      "John||Smith",
    ]);
  });

  it.each(["major", "marshal", "ranger", "an", "in", "hon"])(
    "keeps %s, so the text goes to AI",
    (word) => {
      expect(match(`${word} John Smith`, ["John||Smith"])).toEqual(["ai"]);
    },
  );
});

describe("no AI and no match", () => {
  it.each([
    ["Rob Smithson", "Robert||Smith"],
    ["City of Irving", "Robert||Smith"],
    ["Ana Ramirez", "Juan||Ramirez"],
    ["John Smith", "John||"],
    ["Smith", "S||Smith"],
  ])("%s has no candidate", (text, stored) => {
    expect(match(text, [stored])).toEqual(["no-officer"]);
  });
  it.each([
    ["Officer John Doe", "John||Doe"],
    ["Doe, John", "John||Doe"],
    ["Doe, John 1", "John||Doe"],
    ["John Doe 1", "John||Doe"],
    ["John Doe #2, Officer", "John||Doe"],
    ["John Does 1-10", "John||Doe"],
    ["Does 1-10", "John||Doe"],
    ["John Roe 1", "John||Roe"],
    ["Roes 1-5", "John||Roe"],
    ["1 John Doe", "John||Doe"],
    ["#2 John Doe", "John||Doe"],
    ["3 Jane Doe", "Jane||Doe"],
  ])("%s names nobody", (text, stored) => {
    expect(match(text, [stored])).toEqual(["not-a-person"]);
  });
});

describe("Suffix before the last name (spec scenario)", () => {
  it.each(["Smith, John, Jr.", "Smith Jr., John", "JOHN JR. SMITH"])(
    "%s matches no John Smith Sr.",
    (text) => {
      // The text is read as John Smith Jr., as in "Different suffixes".
      expect(match(text, ["John||Smith|Sr"], ["John Smith Jr"])).toEqual([
        "no-officer",
      ]);
      expect(match(text, ["John||Smith"])).toEqual(["John||Smith"]);
      expect(match(text, ["John||Smith|Jr"])).toEqual(["John||Smith|Jr"]);
    },
  );
});

describe("a text that goes to AI", () => {
  it.each<[string, string[], string[], string[]]>([
    [
      "Robert Thomas Smith",
      ["Robert|James|Smith"],
      ["Robert Thomas Smith"],
      ["no-officer"],
    ],
    [
      "M. Patricia Cantu",
      ["Melissa||Cantu"],
      ["M. Patricia Cantu"],
      ["no-officer"],
    ],
    [
      "Jade Phuong Tran",
      ["Phuong|T|Tran"],
      ["Jade Phuong Tran"],
      ["no-officer"],
    ],
    [
      "Regional Director  Joe Longway",
      ["Joseph|C|Longway"],
      ["Joe Longway"],
      ["Joseph|C|Longway"],
    ],
    ["Director Joe Longway", ["D||Longway"], ["Joe Longway"], ["no-officer"]],
    ["John Smith", ["J||Smith"], ["John Smith"], ["J||Smith"]],
    ["Major Smith", ["M||Smith"], ["Smith"], ["no-officer"]],
    ["Judge Robert Smith", ["Judge||Smith"], ["Robert Smith"], ["no-officer"]],
    [
      "John Smith, Constable",
      ["John||Constable"],
      ["John Smith"],
      ["no-officer"],
    ],
    ["Officer John Judge", ["John||Judge"], ["John Judge"], ["John||Judge"]],
    [
      "Geraldine Senior",
      ["Geraldine||Senior"],
      ["Geraldine Senior"],
      ["Geraldine||Senior"],
    ],
    [
      "Robert Jones, Sgt. Smith",
      ["Robert||Smith"],
      ["Robert Jones", "Smith"],
      ["no-officer", "no-officer"],
    ],
    [
      "Robert Jones Sgt. Smith",
      ["Robert||Smith"],
      ["Robert Jones", "Smith"],
      ["no-officer", "no-officer"],
    ],
    [
      'Robert "Bob" Smith',
      ["Robert|James|Smith"],
      ["Robert Smith"],
      ["Robert|James|Smith"],
    ],
    [
      "Robert 'Bob' Smith",
      ["Robert|James|Smith"],
      ["Robert Smith"],
      ["Robert|James|Smith"],
    ],
    [
      "Robert (Bob) Smith",
      ["Robert|James|Smith"],
      ["Robert Smith"],
      ["Robert|James|Smith"],
    ],
    [
      "Robert and Mary Smith",
      ["Robert||Smith"],
      ["Robert Smith", "Mary Smith"],
      ["Robert||Smith", "no-officer"],
    ],
    [
      "Robert Jones and Mary Smith",
      ["Robert||Smith"],
      ["Robert Jones", "Mary Smith"],
      ["no-officer", "no-officer"],
    ],
    [
      "Robert Jones as next friend of Mary Smith",
      ["Robert||Smith"],
      ["Robert Jones", "Mary Smith"],
      ["no-officer", "no-officer"],
    ],
    [
      "John Doe and Robert Smith",
      ["John||Doe", "Robert||Smith"],
      ["John Doe", "Robert Smith"],
      ["not-a-person", "Robert||Smith"],
    ],
    [
      "Smith, Robert A., Regional Director",
      ["Robert|A|Smith"],
      ["Robert A. Smith"],
      ["Robert|A|Smith"],
    ],
    ["An Thi Nguyen", ["Thi||Nguyen"], ["An Thi Nguyen"], ["no-officer"]],
    ["Nix Steven", ["Steven||Nix"], ["Steven Nix"], ["Steven||Nix"]],
    [
      "John Smith, Senior Corporal",
      ["John||Smith|Sr", "John||Smith|Jr"],
      ["John Smith"],
      ["John||Smith|Sr"],
    ],
    [
      "John Smith, 2nd Lieutenant",
      ["John||Smith|Sr", "John||Smith|Jr"],
      ["John Smith"],
      ["John||Smith|Sr"],
    ],
    [
      "John Smith, in his official capacity",
      ["John||Smith"],
      ["John Smith"],
      ["John||Smith"],
    ],
    [
      "Mary L A Smith",
      ["Mary|Lee Ann|Smith"],
      ["Mary L A Smith"],
      ["Mary|Lee Ann|Smith"],
    ],
  ])("%s", (text, stored, names, expected) => {
    expect(match(text, stored)).toEqual(["ai"]);
    expect(match(text, stored, names)).toEqual(expected);
  });
});

describe("an officer whose stored first name is one letter (spec: Stored initial and only the last name in the text)", () => {
  it("is not a candidate when the only word that starts with it is the last name", () => {
    expect(match("Smith", ["S||Smith"])).toEqual(["no-officer"]);
  });
});

describe("an officer whose first name has no letters or digits", () => {
  it("is never a candidate (owner, 2026-12-21)", () => {
    expect(match("John Smith", [".||Smith"])).toEqual(["no-officer"]);
    expect(match("John Smith", ["-||Smith"])).toEqual(["no-officer"]);
    expect(match("John Smith", [".||Smith", "John||Smith"])).toEqual([
      "John||Smith",
    ]);
  });

  it("is never fitted to a name", () => {
    const name = matcher.readName("John Smith");
    if ("reason" in name) throw new Error("not a name");
    expect(matcher.fitting(name, [officer(".||Smith")])).toEqual([]);
  });
});
