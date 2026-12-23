import { PromptTemplate } from "@langchain/core/prompts";
import { TextPromptClient } from "@langfuse/client";
import { CallbackHandler } from "@langfuse/langchain";
import { expect, it } from "vitest";

it("releases a pending prompt when formatting fails before generation", async () => {
  const handler = new CallbackHandler();
  handler.awaitHandlers = true;
  const prompt = new TextPromptClient({
    name: "summary",
    type: "text",
    version: 1,
    prompt: "Summarize {{article}}",
    config: {},
    labels: [],
    tags: [],
  });
  const chain = PromptTemplate.fromTemplate(prompt.getLangchainPrompt(), {
    metadata: { langfusePrompt: prompt },
  }).pipe((value) => value.toString());

  await expect(chain.invoke({}, { callbacks: [handler] })).rejects.toThrow(
    "Missing value for input article",
  );
  expect(handler["promptToParentRunMap"].size).toBe(0);
});
