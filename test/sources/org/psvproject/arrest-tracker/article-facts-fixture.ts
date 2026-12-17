import type { ArticleFacts } from "../../../../../sources/org/psvproject/arrest-tracker/read-articles.js";

type Person = ArticleFacts["people"][number];
type Job = Person["employment"][number];

export const job = (overrides: Partial<Job> = {}): Job => ({
  agency: "Example Police Department",
  state: "TX",
  role: null,
  from: null,
  to: null,
  status: "unknown",
  duringConduct: "unknown",
  passages: ["Example Police Department"],
  ...overrides,
});

export const person = (
  name: string,
  overrides: Partial<Person> = {},
): Person => ({
  name,
  otherNames: [],
  involvement: "accused",
  rank: null,
  age: null,
  passages: [name],
  employment: [job()],
  accusations: [],
  ...overrides,
});

export const facts = (
  url: string,
  sha256: string,
  people: Person[],
): ArticleFacts => ({
  url,
  sha256,
  reader: "test-reader",
  publishedOn: null,
  people,
  agencies: [],
});
