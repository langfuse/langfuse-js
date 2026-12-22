import { bytesToBase64 } from "@langfuse/core";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("encodes only the visible bytes of a subarray", () => {
  const bytes = Uint8Array.of(1, 0, 255, 2);
  expect(bytesToBase64(bytes.subarray(1, 3))).toBe("AP8=");
  expect(bytesToBase64(bytes.subarray(1, 1))).toBe("");
});

it("produces the same Base64 with and without Buffer", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  const expected = btoa(String.fromCharCode(...bytes));
  expect(bytesToBase64(bytes)).toBe(expected);
  vi.stubGlobal("Buffer", undefined);
  const result = bytesToBase64(bytes);
  expect(result).toBe(expected);
});
