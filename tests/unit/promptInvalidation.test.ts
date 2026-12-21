import { PromptManager } from "@langfuse/client";
import type { LangfuseAPIClient } from "@langfuse/core";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
});

function setup() {
  const name = "support";
  const old = {
    name,
    type: "text" as const,
    version: 1,
    prompt: "old",
    labels: ["production"],
    config: {},
    tags: [],
  };
  const current = { ...old, version: 2, prompt: "new" };
  const { promise: delayed, resolve } = Promise.withResolvers<typeof old>();
  const release = () => resolve(old);
  const get = vi.fn().mockResolvedValue(current);
  const update = vi.fn().mockResolvedValue(current);
  const manager = new PromptManager({
    apiClient: {
      prompts: { get, delete: vi.fn() },
      promptVersion: { update },
    } as unknown as LangfuseAPIClient,
  });
  const promote = () =>
    manager.update({ name, version: 2, newLabels: ["production"] });

  return { manager, name, old, delayed, release, get, update, promote };
}

it("keeps the promoted prompt when an earlier read finishes last", async () => {
  const { manager, name, delayed, release, get, promote } = setup();
  get.mockReturnValueOnce(delayed);
  const pending = manager.get(name);
  await promote();
  expect((await manager.get(name)).version).toBe(2);
  release();
  expect((await pending).version).toBe(1);
  expect((await manager.get(name)).version).toBe(2);
  expect(get).toHaveBeenCalledTimes(2);
});

it("does not restore a deleted prompt from a late refresh", async () => {
  const { manager, name, old, delayed, release, get } = setup();
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  get.mockResolvedValueOnce(old).mockReturnValueOnce(delayed);
  await manager.get(name, { cacheTtlSeconds: 1 });
  clock.mockReturnValue(3000);
  expect((await manager.get(name)).version).toBe(1);
  expect(get).toHaveBeenCalledTimes(2);
  await manager.delete(name);
  get.mockRejectedValueOnce(new Error("prompt missing"));
  vi.spyOn(manager.logger, "error").mockImplementation(() => {});
  release();
  await delayed;
  await expect(manager.get(name)).rejects.toThrow("prompt missing");
});

it("allows a pending read to populate cache after a failed update", async () => {
  const { manager, name, delayed, release, get, update, promote } = setup();
  get.mockReturnValueOnce(delayed);
  const pending = manager.get(name);
  update.mockRejectedValueOnce(new Error("failed"));
  await expect(promote()).rejects.toThrow("failed");
  release();
  await pending;
  expect((await manager.get(name)).version).toBe(1);
  expect(get).toHaveBeenCalledTimes(1);
});

it("keeps pending reads for other names cacheable", async () => {
  const { manager, delayed, release, get, promote } = setup();
  get.mockReturnValueOnce(delayed.then((data) => ({ ...data, name: "other" })));
  const pending = manager.get("other");
  await promote();
  release();
  await pending;
  expect((await manager.get("other")).version).toBe(1);
  expect(get).toHaveBeenCalledTimes(1);
});

it("caches both concurrent reads for different labels", async () => {
  const { manager, name, delayed, release, get } = setup();
  get.mockReturnValueOnce(delayed);
  const pending = manager.get(name, { label: "staging" });
  await manager.get(name);
  release();
  await pending;
  expect((await manager.get(name, { label: "staging" })).version).toBe(1);
  expect((await manager.get(name)).version).toBe(2);
  expect(get).toHaveBeenCalledTimes(2);
});

it("lets a new refresh run without an invalidated one clearing its marker", async () => {
  const { manager, name, old, delayed, release, get, promote } = setup();
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  get.mockResolvedValueOnce(old).mockReturnValueOnce(delayed);
  const read = () => manager.get(name, { cacheTtlSeconds: 1 });
  await read();
  clock.mockReturnValue(3000);
  await read();
  await promote();
  expect((await read()).version).toBe(2);

  clock.mockReturnValue(5000);
  const next = Promise.withResolvers<typeof old>();
  get.mockReturnValueOnce(next.promise);
  expect((await read()).version).toBe(2);
  expect(get).toHaveBeenCalledTimes(4);
  release();
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect((await read()).version).toBe(2);
  expect(get).toHaveBeenCalledTimes(4);
  next.resolve({ ...old, version: 3 });
  await next.promise;
  expect((await read()).version).toBe(3);
});
