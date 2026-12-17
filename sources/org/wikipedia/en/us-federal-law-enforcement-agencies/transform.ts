import type { InputAccounting } from "../../../../../src/cli/transform/accounting.js";
import type {
  EmittedRecords,
  TransformDeps,
  SourceTransform,
} from "../../../../../src/cli/transform/source-transform.js";
import {
  ORGS_FILE,
  OrgsFileSchema,
  SOURCE_ID,
  readCuratedFile,
} from "./model.js";

export const transform: SourceTransform = async ({
  state,
  logger,
}: TransformDeps) => {
  const log = logger ?? { info() {} };
  const orgs =
    (await readCuratedFile(state, ORGS_FILE, OrgsFileSchema))?.agencies ?? [];

  const accounting: InputAccounting = {
    input: ORGS_FILE,
    read: 0,
    emitted: 0,
    reported: 0,
    notSelected: {},
  };
  const federalAgencies: EmittedRecords = {};
  for (const org of orgs) {
    accounting.read += 1;
    if (federalAgencies[org.slug])
      throw new Error(`${SOURCE_ID}: ${ORGS_FILE} repeats slug ${org.slug}`);
    federalAgencies[org.slug] = { spec: { name: org.name, slug: org.slug } };
    accounting.emitted += 1;
  }

  log.info(`federal-le: ${Object.keys(federalAgencies).length} agencies`);

  return {
    artifacts: [{ kind: "FederalAgencies", records: federalAgencies }],
    accounting: [accounting],
  };
};
