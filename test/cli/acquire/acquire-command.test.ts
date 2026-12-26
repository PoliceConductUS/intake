import { readFileSync } from "node:fs";
import {
  mkdtemp,
  mkdir,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it, expect, vi } from "vitest";
import { acquireSource } from "../../../src/cli/acquire/index.js";
import type { AcquireDeps } from "../../../src/cli/transform/source-transform.js";
import { loadSourceAcquire } from "../../../src/cli/transform/load-source-module.js";
import { parse as parseYaml } from "yaml";
import { readLogRecords, wasLogOpen } from "../command-log.js";

const fixtureSourcesRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../fixtures/sources",
);

const tempDirs: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});

async function makeWorkspace(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "intake-acquire-"));
  tempDirs.push(dir);
  return dir;
}

// A createCommandDirectory that mirrors the real command layout under the
// workspace, so the pointer paths the test asserts are workspace-relative.
function fakeCreateCommandDirectory(commandId: string) {
  return async (
    env: Record<string, string | undefined>,
    options: { namespace?: string } = {},
  ) => {
    const commandDirectory = path.join(
      env.INTAKE_WORKSPACE as string,
      "command",
      commandId,
    );
    const outputDirectory = path.join(
      commandDirectory,
      options.namespace ?? "intake",
      "output",
    );
    await mkdir(outputDirectory, { recursive: true });
    return {
      commandDirectory,
      commandName: commandId,
      commandPath: "",
      outputDirectory,
    };
  };
}

function baseDeps(workspace: string, overrides = {}) {
  return {
    sourcesRoot: fixtureSourcesRoot,
    env: { INTAKE_WORKSPACE: workspace },
    workspace,
    state: path.join(workspace, "state", "acquire-source"),
    loadSourceAcquire,
    createCommandDirectory: fakeCreateCommandDirectory("cmd-1"),
    data: {
      agencies: async () => ({ items: [] }),
      agencyNamesInState: async () => [],
    },
    terminal: false as const,
    ...overrides,
  };
}

describe("acquireSource", () => {
  it("makes completed and interrupted inputs available to a new acquisition", async () => {
    const workspace = await makeWorkspace();
    const state = path.join(workspace, "state", "acquire-source");
    const latest = "command/completed/acquire-source/output";
    const resume = "command/interrupted/acquire-source/output";
    await mkdir(state, { recursive: true });
    await mkdir(path.join(workspace, latest), { recursive: true });
    await mkdir(path.join(workspace, resume), { recursive: true });
    await writeFile(
      path.join(workspace, latest, "existing.txt"),
      "from completed",
    );
    await writeFile(
      path.join(state, "acquire.yaml"),
      `latest: ${latest}\nresume: ${resume}\n`,
    );
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        loadSourceAcquire: async () => async (deps: AcquireDeps) => {
          // Exercise a consumer of the previous input capability.
          for (const dir of deps.previousSourceDirs ?? []) {
            try {
              await writeFile(
                path.join(deps.sourceDir, "reused.txt"),
                await readFile(path.join(dir, "existing.txt")),
              );
              return;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                throw error;
            }
          }
          throw new Error("Previous completed input unavailable");
        },
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(
      await readFile(
        path.join(workspace, "command/cmd-1/acquire-source/output/reused.txt"),
        "utf8",
      ),
    ).toBe("from completed");
  });
  it("writes the source's output under the command and points latest at it", async () => {
    const workspace = await makeWorkspace();
    const result = await acquireSource("acquire-source", baseDeps(workspace));

    expect(result.exitCode).toBe(0);
    const outputRel = "command/cmd-1/acquire-source/output";
    expect(
      await readFile(
        path.join(workspace, "command/cmd-1/acquire-source/acquire-complete"),
        "utf8",
      ),
    ).toBe("");
    expect(
      JSON.parse(
        await readFile(path.join(workspace, outputRel, "roster.json"), "utf8"),
      ),
    ).toEqual({ acquired: true });

    const pointer = parseYaml(
      await readFile(
        path.join(workspace, "state", "acquire-source", "acquire.yaml"),
        "utf8",
      ),
    );
    expect(pointer).toEqual({ latest: outputRel });
  });

  it("hands the source clients that keep results under its namespace and name the command", async () => {
    const workspace = await makeWorkspace();
    vi.stubGlobal("fetch", async () => new Response("hello"));
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        loadSourceAcquire: async () => async (deps: AcquireDeps) => {
          const download = await deps.clients.download.download(
            "https://files.example.org/a.txt",
          );
          if (download.status !== "succeeded") throw new Error(download.status);
          await writeFile(
            path.join(deps.sourceDir, "command.txt"),
            download.outcome.commandId,
          );
        },
      }),
    );

    expect(result).toEqual({ exitCode: 0 });
    expect(
      await readFile(
        path.join(workspace, "command/cmd-1/acquire-source/output/command.txt"),
        "utf8",
      ),
    ).toBe("cmd-1");
    expect(
      (
        await readdir(
          path.join(
            workspace,
            "state/intake/namespaces/acquire-source/BinaryFile",
          ),
        )
      ).sort(),
    ).toEqual([
      // sha256("hello")
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824.BinaryFile.yaml",
      "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824.txt",
    ]);
  });

  it("fails when calls were skipped because a service went down, and is not recorded as completed", async () => {
    const workspace = await makeWorkspace();
    let checks = 0;
    // The download client checks a host by asking for its root, "/". The
    // first check answers, so the download is tried; the download itself gets
    // a 503, and every later check gets no answer, so the host counts as down
    // and the call is skipped.
    vi.stubGlobal("fetch", async (url: string) => {
      if (new URL(url).pathname !== "/")
        return new Response("", {
          status: 503,
          headers: { "retry-after": "0" },
        });
      if (++checks > 1) throw new Error("no answer");
      return new Response("");
    });
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        loadSourceAcquire: async () => async (deps: AcquireDeps) => {
          const download = await deps.clients.download.download(
            "https://files.example.org/a.txt",
          );
          if (download.status !== "skipped") throw new Error(download.status);
        },
      }),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(
      /^acquire-source: the acquire is not complete\. Run it again to make the skipped calls\.\ndownload files\.example\.org: went down at \S+; 1 call\(s\) skipped\. Try again after \S+\.\n$/,
    );
    const pointer = await readFile(
      path.join(workspace, "state", "acquire-source", "acquire.yaml"),
      "utf8",
    );
    expect(pointer).toContain("resume:");
    expect(pointer).not.toContain("latest:");
  });

  it("resumes a prior in-progress acquire and reports how to start fresh", async () => {
    const workspace = await makeWorkspace();
    const state = path.join(workspace, "state", "acquire-source");
    const priorOutput = path.join(
      workspace,
      "command",
      "cmd-0",
      "acquire-source",
      "output",
    );
    await mkdir(priorOutput, { recursive: true });
    await writeFile(path.join(priorOutput, "carried.txt"), "kept");
    await mkdir(state, { recursive: true });
    await writeFile(
      path.join(state, "acquire.yaml"),
      "resume: command/cmd-0/acquire-source/output\n",
    );

    const logged: string[] = [];
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        terminal: { write: (m: string) => logged.push(m) },
      }),
    );

    expect(result.exitCode).toBe(0);
    const outputDir = path.join(
      workspace,
      "command",
      "cmd-1",
      "acquire-source",
      "output",
    );
    expect(await readFile(path.join(outputDir, "carried.txt"), "utf8")).toBe(
      "kept",
    );
    expect(logged.some((m) => /resuming the previous acquire/.test(m))).toBe(
      true,
    );
    expect(logged.some((m) => /start fresh/.test(m))).toBe(true);
  });

  it("returns exit 1 when the source does not support acquire", async () => {
    const workspace = await makeWorkspace();
    const result = await acquireSource(
      "ok-source",
      baseDeps(workspace, {
        state: path.join(workspace, "state", "ok-source"),
      }),
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/does not support acquire/);
  });

  it("returns exit 1 and surfaces the error when acquire throws", async () => {
    const workspace = await makeWorkspace();
    const result = await acquireSource(
      "boom-source",
      baseDeps(workspace, {
        loadSourceAcquire: vi.fn(async () => async () => {
          throw new Error("network down");
        }),
      }),
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/network down/);
    await expect(
      readFile(
        path.join(workspace, "command/cmd-1/acquire-source/acquire-complete"),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("writes each line it prints to <command-name>.log in the command folder", async () => {
    const workspace = await makeWorkspace();
    const printed: string[] = [];
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        terminal: { write: (text: string) => printed.push(text) },
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(printed).toEqual(["acquire-source: wrote roster.json\n"]);
    const records = await readLogRecords(
      path.join(workspace, "command/cmd-1/cmd-1.log"),
    );
    expect(records.map((record) => record.msg)).toEqual([
      "acquire-source: wrote roster.json",
    ]);
    expect(
      await wasLogOpen(path.join(workspace, "command/cmd-1/cmd-1.log")),
    ).toBe(false);
  });

  it("writes each record to the file before the source continues", async () => {
    const workspace = await makeWorkspace();
    const logPath = path.join(workspace, "command/cmd-1/cmd-1.log");
    let onDisk = "";
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        loadSourceAcquire: vi.fn(async () => async (deps: AcquireDeps) => {
          deps.logger?.info("fetched page 1");
          onDisk = readFileSync(logPath, "utf8");
        }),
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(onDisk).toContain('"msg":"fetched page 1"');
  });

  it.each([
    ["warn", []],
    ["info", ["fetched page 1\n"]],
    ["debug", ["fetched page 1\n"]],
    ["trace", ["fetched page 1\n"]],
  ])(
    "at LOG_LEVEL %s prints and logs the progress lines %j",
    async (level, expected) => {
      const workspace = await makeWorkspace();
      const printed: string[] = [];
      const result = await acquireSource(
        "acquire-source",
        baseDeps(workspace, {
          env: { INTAKE_WORKSPACE: workspace, LOG_LEVEL: level },
          terminal: { write: (text: string) => printed.push(text) },
          loadSourceAcquire: vi.fn(async () => async (deps: AcquireDeps) => {
            deps.logger?.info("fetched page 1");
          }),
        }),
      );
      expect(result.exitCode).toBe(0);
      expect(printed).toEqual(expected);
      expect(
        (
          await readLogRecords(path.join(workspace, "command/cmd-1/cmd-1.log"))
        ).map((record) => `${String(record.msg)}\n`),
      ).toEqual(expected);
    },
  );

  it("records the thrown error as the last record of its log without printing it twice", async () => {
    const workspace = await makeWorkspace();
    const printed: string[] = [];
    const result = await acquireSource(
      "acquire-source",
      baseDeps(workspace, {
        terminal: { write: (text: string) => printed.push(text) },
        loadSourceAcquire: vi.fn(async () => async (deps: AcquireDeps) => {
          deps.logger?.info("fetched page 1");
          throw new Error("HTTP 503 on page 2");
        }),
      }),
    );
    expect(result).toEqual({ exitCode: 1, stderr: "HTTP 503 on page 2\n" });
    expect(printed).toEqual(["fetched page 1\n"]);
    const records = await readLogRecords(
      path.join(workspace, "command/cmd-1/cmd-1.log"),
    );
    expect(records.map((record) => record.msg)).toEqual([
      "fetched page 1",
      undefined,
    ]);
    expect(records.at(-1)).toMatchObject({
      level: 50,
      error: {
        type: "Error",
        message: "HTTP 503 on page 2",
        stack: expect.stringContaining("Error: HTTP 503 on page 2\n    at "),
      },
    });
    expect(
      await wasLogOpen(path.join(workspace, "command/cmd-1/cmd-1.log")),
    ).toBe(false);
  });
});
