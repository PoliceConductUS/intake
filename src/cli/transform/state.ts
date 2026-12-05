import { mkdir } from "node:fs/promises";
import { intakeWorkspace } from "../command-directory.js";
import { sourceStatePath } from "../../shared/workspace-layout.js";

export async function sourceStateDir(
  env: Record<string, string | undefined>,
  sourceId: string,
): Promise<string> {
  const stateDirectory = sourceStatePath(intakeWorkspace(env), sourceId);

  try {
    await mkdir(stateDirectory, { recursive: true });
  } catch {
    throw new Error(
      `Source state directory is not writable: ${stateDirectory}`,
    );
  }

  return stateDirectory;
}
