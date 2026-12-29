import type { IntakeSource } from "../../../../src/cli/intake-source.js";
import { acquire } from "./acquire.js";
import { transform } from "./transform.js";

export const source = {
  description:
    "PoliceActivity (YouTube) — videos found by searching the channel per agency, linked to any officer at that agency the video names (matched by intake's officer matcher, ADR 0022/0023). The channel's framing is an attributed claim; only the resolved officer link is a fact, cited to the naming passage.",
  produces: ["CoverageLinks", "CoverageLinkAgencyPersonnel"],
  acquire,
  transform,
} satisfies IntakeSource;
