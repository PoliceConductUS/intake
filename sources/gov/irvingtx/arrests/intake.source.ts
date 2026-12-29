import type { IntakeSource } from "../../../../src/cli/intake-source.js";
import { acquire } from "./acquire.js";
import { transform } from "./transform.js";

export const source = {
  produces: [
    "Agencies",
    "AgencyPersonnel",
    "PoliceBeats",
    "Arrests",
    "ArrestAgencyPersonnel",
    "ArrestCharges",
    "ArrestIncidents",
    "ArrestOffenses",
    "CensusTractHouseholdIncomes",
  ],
  acquire,
  transform,
} satisfies IntakeSource;
