import type { IntakeSource } from "../../../../../src/cli/intake-source.js";
import { acquire } from "./acquire.js";
import { transform } from "./transform.js";

export const source = {
  description:
    "US federal law-enforcement agencies — each agency (FBI, DEA, …) as a federal_agency. Agencies are discovered from Wikipedia and curated in state.",
  produces: ["FederalAgencies"],
  acquire,
  transform,
} satisfies IntakeSource;
