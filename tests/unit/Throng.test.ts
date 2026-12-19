import { createTaskFromThrong } from "@langfuse/client";
import { describe, expect, it, vi } from "vitest";

const config = { repo: "/fixtures/project", model: "ollama/test" };
const outcome = { text: "Migrate imports", stopped: null };
const event = { type: "result", exit_code: 0, outcome };
const stdout = '{"type":"step"}\r\n' + JSON.stringify(event) + "\r\n";

describe("createTaskFromThrong", () => {
  it("returns the terminal plan and passes the prompt only on stdin", async () => {
    const execute = vi.fn().mockResolvedValue({ stdout, exitCode: 0 });
    const task = createTaskFromThrong({ ...config, execute, timeoutMs: 9000 });
    const input = "--apply $(untrusted)\nsecond line";
    await expect(task({ input })).resolves.toBe(outcome.text);
    expect(execute).toHaveBeenCalledWith(
      "throng",
      [
        "--mode",
        "plan",
        "--repo",
        ".",
        "--model",
        config.model,
        "--json",
        "-p",
        "-",
      ],
      {
        cwd: config.repo,
        input,
        shell: false,
        timeout: 9000,
        reject: true,
        encoding: "utf8",
      },
    );
  });
  it("only installs a pinned release on request", async () => {
    const execute = vi.fn().mockResolvedValue({ stdout, exitCode: 0 });
    const task = createTaskFromThrong({ ...config, execute, install: true });
    await task({ input: "plan" });
    expect(execute.mock.calls[0][0]).toBe("mise");
    expect(execute.mock.calls[0][1].slice(0, 5)).toEqual([
      "--no-config",
      "x",
      "aqua:Mattbusel/throng@0.5.20",
      "--",
      "throng",
    ]);
  });
  it("rejects timeouts that overflow the runner timer", () => {
    expect(() =>
      createTaskFromThrong({ ...config, execute: vi.fn(), timeoutMs: 2 ** 31 }),
    ).toThrow("timeout");
  });
  it("rejects missing input before launching", async () => {
    const execute = vi.fn();
    await expect(
      createTaskFromThrong({ ...config, execute })({}),
    ).rejects.toThrow("input");
    expect(execute).not.toHaveBeenCalled();
  });
  it.each([
    { stdout, exitCode: 1 },
    { stdout: stdout + "truncated", exitCode: 0 },
    { stdout: JSON.stringify({ ...event, exit_code: 1 }), exitCode: 0 },
    {
      stdout: JSON.stringify({
        ...event,
        outcome: { ...outcome, stopped: "limit" },
      }),
      exitCode: 0,
    },
    { stdout: JSON.stringify({ ...event, type: "step" }), exitCode: 0 },
  ])("rejects unsuccessful results %#", async (result) => {
    const task = createTaskFromThrong({
      ...config,
      execute: async () => result,
    });
    await expect(task({ input: "plan" })).rejects.toThrow("Throng");
  });
  it("keeps execution diagnostics out of experiment errors", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("private stderr"));
    const task = createTaskFromThrong({ ...config, execute });
    await expect(task({ input: "plan" })).rejects.toThrow(
      /^Throng failed to produce a result\.$/,
    );
  });
});
