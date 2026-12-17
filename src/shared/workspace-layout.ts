import path from "node:path";
import { assertValidSourceId } from "./source-namespace.js";

// The one workspace layout (ADR 0045). Every workspace path is built here.
export function commandRoot(workspace: string): string {
  return path.join(workspace, "command");
}

export function commandOutputDir(
  commandDirectory: string,
  namespace: string,
): string {
  assertValidSourceId(namespace);
  return path.join(commandDirectory, namespace, "output");
}

export function stateRoot(workspace: string): string {
  return path.join(workspace, "state");
}

export function sourceStatePath(workspace: string, namespace: string): string {
  assertValidSourceId(namespace);
  return path.join(stateRoot(workspace), namespace);
}

export function intakeStateRoot(workspace: string): string {
  return path.join(stateRoot(workspace), "intake", "namespaces");
}

export function intakeStatePath(
  workspace: string,
  namespace: string,
  kind: string,
): string {
  assertValidSourceId(namespace);
  return path.join(intakeStateRoot(workspace), namespace, kind);
}
