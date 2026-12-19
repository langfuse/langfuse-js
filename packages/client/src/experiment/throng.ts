import type { ExperimentTask } from "./types.js";

/**
 * Evaluate repository plans from the Throng CLI against string dataset items.
 * Supply execa (v9) on the server so the universal client stays runtime independent.
 * Use a trusted, isolated checkout and trusted prompts. Plan mode is not a sandbox:
 * project configuration can start MCP servers and code may go to the model provider.
 * The runner inherits credentials and normal model charges apply.
 *
 * @example
 * ```typescript
 * import { execa } from "execa";
 * import { createTaskFromThrong } from "@langfuse/client";
 *
 * const task = createTaskFromThrong({
 *   execute: execa,
 *   repo: "/srv/fixtures/checkout",
 *   model: "ollama/qwen3:4b",
 *   install: true, // allow mise to fetch the pinned GitHub release
 * });
 * await langfuse.experiment.run({
 *   name: "migration-plans",
 *   data: [{ input: "Plan the migration to ESM." }],
 *   task,
 *   maxConcurrency: 1,
 * });
 * ```
 */
export function createTaskFromThrong({
  execute,
  repo,
  model,
  install = false,
  timeoutMs = 120000,
}: {
  execute: (
    file: string,
    args: string[],
    options: {
      cwd: string;
      input: string;
      shell: false;
      timeout: number;
      reject: true;
      encoding: "utf8";
    },
  ) => PromiseLike<{ stdout: string; exitCode?: number }>;
  /** Absolute path to a trusted checkout on the runner. */
  repo: string;
  model: string;
  /** Use mise to acquire Mattbusel/throng 0.5.20 instead of using throng on PATH. */
  install?: boolean;
  timeoutMs?: number;
}): ExperimentTask<string> {
  if (
    !repo.trim() ||
    !model.trim() ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > 2_147_483_647
  ) {
    throw new Error(
      "Expected a checkout, model and valid Throng timeout in milliseconds.",
    );
  }
  const args = [
    "--mode",
    "plan",
    "--repo",
    ".",
    "--model",
    model,
    "--json",
    "-p",
    "-",
  ];
  if (install) {
    args.unshift(
      "--no-config",
      "x",
      "aqua:Mattbusel/throng@0.5.20",
      "--",
      "throng",
    );
  }

  return async ({ input }) => {
    if (typeof input !== "string" || !input.trim()) {
      throw new Error("Throng requires a non-empty string input.");
    }
    // Experiment errors are recorded. Never forward stderr or intermediate tool events.
    let event;
    try {
      const result = await execute(install ? "mise" : "throng", args, {
        cwd: repo,
        input,
        shell: false,
        timeout: timeoutMs,
        reject: true,
        encoding: "utf8",
      });
      if (result.exitCode !== 0) throw new Error();
      const output = result.stdout.trimEnd();
      event = JSON.parse(output.slice(output.lastIndexOf("\n") + 1));
    } catch {
      throw new Error("Throng failed to produce a result.");
    }
    if (
      event?.type !== "result" ||
      event.exit_code !== 0 ||
      event.outcome?.stopped !== null ||
      typeof event.outcome.text !== "string" ||
      !event.outcome.text.trim()
    ) {
      throw new Error("Throng did not complete the plan.");
    }
    return event.outcome.text;
  };
}
