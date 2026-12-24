import { describe, expect, it } from "vitest";

import { LangfusePromptCache } from "../../packages/client/src/prompt/promptCache.js";
import type { LangfusePromptClient } from "../../packages/client/src/prompt/promptClients.js";

function makeCachedPrompt(name: string): LangfusePromptClient {
  return { name } as LangfusePromptClient;
}

function seededCache(): {
  cache: LangfusePromptCache;
  fooKeys: string[];
  foobarKeys: string[];
} {
  const cache = new LangfusePromptCache();
  const fooKeys = [
    cache.createKey({ name: "foo", label: "production" }),
    cache.createKey({ name: "foo", version: 1 }),
  ];
  const foobarKeys = [
    cache.createKey({ name: "foobar", label: "production" }),
    cache.createKey({ name: "foobar", version: 2 }),
  ];

  for (const key of fooKeys) cache.set(key, makeCachedPrompt("foo"));
  for (const key of foobarKeys) cache.set(key, makeCachedPrompt("foobar"));

  return { cache, fooKeys, foobarKeys };
}

function valueAt(cache: LangfusePromptCache, key: string) {
  return cache.getIncludingExpired(key)?.value ?? null;
}

describe("LangfusePromptCache.invalidate", () => {
  it("leaves a name that only shares the invalidated name as a prefix cached", () => {
    const { cache, fooKeys, foobarKeys } = seededCache();

    cache.invalidate("foo");

    for (const key of fooKeys) {
      expect(valueAt(cache, key), `${key} should be invalidated`).toBeNull();
    }
    for (const key of foobarKeys) {
      expect(valueAt(cache, key), `${key} should survive`).not.toBeNull();
    }
  });

  it("does not invalidate a hyphenated name that merely starts with the invalidated name", () => {
    const cache = new LangfusePromptCache();
    const fooKeys = [
      cache.createKey({ name: "foo", label: "production" }),
      cache.createKey({ name: "foo", version: 1 }),
    ];
    const hyphenatedKeys = [
      cache.createKey({ name: "foo-other", label: "production" }),
      cache.createKey({ name: "foo-other", version: 3 }),
    ];
    for (const key of fooKeys) cache.set(key, makeCachedPrompt("foo"));
    for (const key of hyphenatedKeys) {
      cache.set(key, makeCachedPrompt("foo-other"));
    }

    cache.invalidate("foo");

    for (const key of fooKeys) {
      expect(valueAt(cache, key), `${key} should be invalidated`).toBeNull();
    }
    for (const key of hyphenatedKeys) {
      expect(valueAt(cache, key), `${key} should survive`).not.toBeNull();
    }
  });

  it.each(["foo-label:other", "foo-version:other"])(
    "preserves %s when invalidating foo",
    (name) => {
      const cache = new LangfusePromptCache();
      const fooKeys = [
        cache.createKey({ name: "foo", label: "production" }),
        cache.createKey({ name: "foo", version: 1 }),
      ];
      const otherKeys = [
        cache.createKey({ name, label: "production" }),
        cache.createKey({ name, version: 2 }),
      ];
      for (const key of fooKeys) cache.set(key, makeCachedPrompt("foo"));
      for (const key of otherKeys) cache.set(key, makeCachedPrompt(name));

      cache.invalidate("foo");

      for (const key of fooKeys) expect(valueAt(cache, key)).toBeNull();
      for (const key of otherKeys) expect(valueAt(cache, key)).not.toBeNull();

      cache.invalidate(name);
      for (const key of otherKeys) expect(valueAt(cache, key)).toBeNull();
    },
  );

  it("still invalidates every cached version of the exact name (control)", () => {
    const { cache, fooKeys, foobarKeys } = seededCache();

    cache.invalidate("foobar");

    for (const key of foobarKeys) {
      expect(valueAt(cache, key), `${key} should be invalidated`).toBeNull();
    }
    for (const key of fooKeys) {
      expect(valueAt(cache, key), `${key} should survive`).not.toBeNull();
    }
  });
});
