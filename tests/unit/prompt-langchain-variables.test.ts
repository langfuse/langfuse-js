import { TextPromptClient } from "@langfuse/client";
import { describe, expect, it } from "vitest";

const makeClient = (prompt: string) =>
  new TextPromptClient({
    name: "unicode-variables",
    version: 1,
    prompt,
    type: "text",
    config: {},
    labels: [],
    tags: [],
  });

describe("getLangchainPrompt variable conversion", () => {
  it("converts Unicode variable names the same way compile() fills them", () => {
    const client = makeClient("Hallo {{größe}}, こんにちは {{名前}}!");

    expect(client.getLangchainPrompt()).toBe(
      "Hallo {größe}, こんにちは {名前}!",
    );
  });

  it("keeps the existing ASCII and underscore behaviour", () => {
    const client = makeClient("{{first_name}} {{x1}} {{_private}}");

    expect(client.getLangchainPrompt()).toBe("{first_name} {x1} {_private}");
  });

  it("does not treat unrelated doubled braces as variables", () => {
    const client = makeClient("literal {{not-a-var}} and {{größe}}");

    expect(client.getLangchainPrompt()).toBe(
      "literal {{not-a-var}} and {größe}",
    );
  });
});
