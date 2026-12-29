import { copyFile, cp, mkdir } from "node:fs/promises";
import path from "node:path";
import type { SourceAcquire } from "../../../../src/cli/transform/source-transform.js";
import { intakeWorkspace } from "../../../../src/cli/command-directory.js";
import { TCOLE_ID_FILE } from "../../../../src/cli/transform/arrest-officers.js";
import { readEvidence, WORKBOOK_NAME } from "./evidence.js";

/**
 * Acquire an explicit, source-hash-matched evidence bundle: verify it and
 * copy it. An acquisition holds only what was acquired; the transform computes
 * the normalized bookings from it on every run.
 */
export const acquire: SourceAcquire = async ({ sourceDir, env, logger }) => {
  const input = path.join(
    intakeWorkspace(env),
    "gov/irvingtx/arrests",
    "source",
  );
  const { arrests, chargeRows, tcoleIds } = await readEvidence(input);
  await mkdir(path.join(sourceDir, "evidence"), { recursive: true });
  await copyFile(
    path.join(input, WORKBOOK_NAME),
    path.join(sourceDir, "evidence", WORKBOOK_NAME),
  );
  await cp(
    path.join(input, "geography"),
    path.join(sourceDir, "evidence", "geography"),
    { recursive: true },
  );
  if (tcoleIds !== undefined)
    await copyFile(
      path.join(input, TCOLE_ID_FILE),
      path.join(sourceDir, "evidence", TCOLE_ID_FILE),
    );
  logger?.info(
    `gov/irvingtx/arrests: ${arrests.length} bookings, ${chargeRows} source charge rows, original workbook and geographic evidence preserved`,
  );
  logger?.info(
    tcoleIds === undefined
      ? `gov/irvingtx/arrests: no placed ${TCOLE_ID_FILE}; no officer has a TCOLE ID from a file`
      : `gov/irvingtx/arrests: ${tcoleIds} TCOLE ID(s) from the placed ${TCOLE_ID_FILE}`,
  );
};
