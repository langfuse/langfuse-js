import { describe, expect, it } from "vitest";
import { parseCompletionOutput } from "../../packages/openai/src/parseOpenAI.js";

describe("parseCompletionOutput", () => {
  it("returns an empty string when choices is empty or has a non-object entry", () => {
    expect(parseCompletionOutput({ choices: [] })).toBe("");
    expect(parseCompletionOutput({ choices: [null] })).toBe("");
    expect(parseCompletionOutput({ choices: [undefined] })).toBe("");
  });

  it("extracts message or text from the first choice", () => {
    const message = { role: "assistant", content: "hello" };
    expect(parseCompletionOutput({ choices: [{ message }] })).toEqual(message);
    expect(parseCompletionOutput({ choices: [{ text: "hi" }] })).toBe("hi");
  });
});
