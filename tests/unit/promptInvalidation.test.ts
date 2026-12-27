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

it.each([true, false])(
  "keeps the promoted prompt after a late read (cache refilled: %s)",
  async (refillCache) => {
    const { manager, name, delayed, release, get, promote } = setup();
    get.mockReturnValueOnce(delayed);
    const pending = manager.get(name);
    await promote();
    if (refillCache) {
      expect((await manager.get(name)).version).toBe(2);
    }
    release();
    expect((await pending).version).toBe(1);
    expect((await manager.get(name)).version).toBe(2);
    expect(get).toHaveBeenCalledTimes(2);
  },
);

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

it.each(["other", "support-other"])(
  "keeps pending reads for another prompt (%s) cacheable",
  async (otherName) => {
    const { manager, delayed, release, get, promote } = setup();
    get.mockReturnValueOnce(
      delayed.then((data) => ({ ...data, name: otherName })),
    );
    const pending = manager.get(otherName);
    await promote();
    release();
    await pending;
    expect((await manager.get(otherName)).version).toBe(1);
    expect(get).toHaveBeenCalledTimes(1);
  },
);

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

it.each(["resolve", "reject"] as const)(
  "keeps the newer refresh registered when an invalidated refresh %ss",
  async (settle) => {
    const { manager, name, old, get, promote } = setup();
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    const invalidated = Promise.withResolvers<typeof old>();
    vi.spyOn(manager.logger, "warn").mockImplementation(() => {});
    vi.spyOn(manager.logger, "error").mockImplementation(() => {});
    get.mockResolvedValueOnce(old).mockReturnValueOnce(invalidated.promise);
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
    if (settle === "resolve") {
      invalidated.resolve(old);
    } else {
      invalidated.reject(new Error("refresh failed"));
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect((await read()).version).toBe(2);
    expect(get).toHaveBeenCalledTimes(4);
    next.resolve({ ...old, version: 3 });
    await next.promise;
    expect((await read()).version).toBe(3);
  },
);

it("discards reads from every previous invalidation", async () => {
  const { manager, name, old, delayed, release, get, promote } = setup();
  const intermediate = Promise.withResolvers<typeof old>();
  get.mockReturnValueOnce(delayed).mockReturnValueOnce(intermediate.promise);
  const first = manager.get(name);
  await promote();
  const second = manager.get(name);
  await manager.delete(name, { version: 2 });
  get.mockResolvedValueOnce({ ...old, version: 3 });
  expect((await manager.get(name)).version).toBe(3);

  intermediate.resolve({ ...old, version: 2 });
  expect((await second).version).toBe(2);
  release();
  expect((await first).version).toBe(1);
  expect((await manager.get(name)).version).toBe(3);
  expect(get).toHaveBeenCalledTimes(3);
});

it.each([{ label: "staging" }, { version: 1 }])(
  "does not restore invalidated cache entries for %o",
  async (options) => {
    const { manager, name, old, delayed, release, get, promote } = setup();
    get.mockReturnValueOnce(
      delayed.then((data) => ({ ...data, labels: ["production", "staging"] })),
    );
    const pending = manager.get(name, options);
    await promote();
    release();
    expect((await pending).labels).toEqual(["production", "staging"]);
    get.mockResolvedValueOnce({ ...old, labels: ["staging"] });
    expect((await manager.get(name, options)).labels).toEqual(["staging"]);
    expect(get).toHaveBeenCalledTimes(2);
  },
);

it("retries a failed refresh while preserving stale data", async () => {
  const { manager, name, old, get } = setup();
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  vi.spyOn(manager.logger, "warn").mockImplementation(() => {});
  vi.spyOn(manager.logger, "error").mockImplementation(() => {});
  const refresh = Promise.withResolvers<typeof old>();
  get.mockResolvedValueOnce(old).mockReturnValueOnce(refresh.promise);
  const read = () => manager.get(name, { cacheTtlSeconds: 1 });
  await read();
  clock.mockReturnValue(3000);
  expect((await Promise.all([read(), read()])).map((p) => p.version)).toEqual([
    1, 1,
  ]);
  expect(get).toHaveBeenCalledTimes(2);

  refresh.reject(new Error("refresh failed"));
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect((await read()).version).toBe(1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect((await read()).version).toBe(2);
  expect(get).toHaveBeenCalledTimes(3);
});
