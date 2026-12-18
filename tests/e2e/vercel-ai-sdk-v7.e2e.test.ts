import { randomUUID } from "crypto";
import fs from "fs/promises";

import { openai } from "@ai-sdk/openai";
import { LangfuseClient } from "@langfuse/client";
import type { ObservationV2 } from "@langfuse/core";
import { propagateAttributes, startActiveObservation } from "@langfuse/tracing";
import { LangfuseVercelAiSdkIntegration } from "@langfuse/vercel-ai-sdk";
import { embed, generateText, streamText, tool } from "ai";
import { describe, it, beforeEach, afterEach, expect } from "vitest";
import z from "zod";

import { ServerAssertions } from "./helpers/serverAssertions.js";
import {
  setupServerTestEnvironment,
  teardownServerTestEnvironment,
  type ServerTestEnvironment,
} from "./helpers/serverSetup.js";

const weatherTool = tool({
  description: "Get the weather in a location",
  inputSchema: z.object({
    location: z.string().describe("The location to get the weather for"),
  }),
  execute: async ({ location }) => ({
    location,
    temperature: 72 + Math.floor(Math.random() * 21) - 10,
  }),
});

type TraceAttributes = {
  userId: string;
  sessionId: string;
  metadata: Record<string, string>;
  tags: string[];
};

type LangfuseRuntimeContext = {
  feature?: string;
  langfusePrompt?: {
    name: string;
    version: number;
    isFallback?: boolean;
  };
};

function telemetry(functionId: string) {
  return {
    isEnabled: true,
    functionId,
    includeRuntimeContext: {
      feature: true,
      langfusePrompt: true,
    },
    integrations: new LangfuseVercelAiSdkIntegration(),
  };
}

function runtimeContext(context?: LangfuseRuntimeContext) {
  return context;
}

async function withTrace<T>({
  functionId,
  traceAttributes,
  run,
}: {
  functionId: string;
  traceAttributes?: TraceAttributes;
  run: () => Promise<T>;
}) {
  return startActiveObservation(functionId, async (span) => {
    const result = traceAttributes
      ? await propagateAttributes(
          {
            userId: traceAttributes.userId,
            sessionId: traceAttributes.sessionId,
            metadata: traceAttributes.metadata,
            tags: traceAttributes.tags,
          },
          run,
        )
      : await run();

    return [result, span] as const;
  });
}

/**
 * Trace attributes are propagated onto the AI SDK observations created inside
 * `propagateAttributes` (the wrapping span is started before it).
 */
function expectTraceAttributes(
  observations: ObservationV2[],
  traceAttributes: TraceAttributes,
) {
  const sdkObservations = observations.filter((o) => o.parentObservationId);
  expect(sdkObservations.length).toBeGreaterThan(0);

  for (const observation of sdkObservations) {
    expect(observation.userId).toBe(traceAttributes.userId);
    expect(observation.sessionId).toBe(traceAttributes.sessionId);
    expect([...(observation.tags ?? [])].sort()).toEqual(
      [...traceAttributes.tags].sort(),
    );
    expect(observation.metadata).toMatchObject(traceAttributes.metadata);
  }
}

function expectGenerationBasics({
  observations,
  modelName,
  maxTokens,
}: {
  observations: ObservationV2[];
  modelName: string;
  maxTokens?: number;
}) {
  const generations = observations.filter(
    (observation) => observation.type === "GENERATION",
  );
  expect(generations.length).toBeGreaterThan(0);

  for (const generation of generations) {
    expect(generation.input).toBeDefined();
    expect(generation.output).toBeDefined();
    expect(generation.model).toContain(modelName);

    if (maxTokens !== undefined) {
      expect(generation.modelParameters).toMatchObject({
        max_tokens: maxTokens,
      });
    }

    expect(generation.costDetails?.input).toBeGreaterThan(0);
    expect(generation.costDetails?.output).toBeGreaterThan(0);
    expect(generation.costDetails?.total).toBeGreaterThan(0);
    expect(generation.usageDetails?.input).toBeGreaterThan(0);
    expect(generation.usageDetails?.output).toBeGreaterThan(0);
    expect(generation.usageDetails?.total).toBeGreaterThan(0);
  }

  return generations;
}

describe("Vercel AI SDK v7 integration E2E tests", () => {
  let langfuseClient: LangfuseClient;
  let testEnv: ServerTestEnvironment;
  let assertions: ServerAssertions;

  beforeEach(async () => {
    testEnv = await setupServerTestEnvironment();
    langfuseClient = new LangfuseClient();
    assertions = new ServerAssertions();
  });

  afterEach(async () => {
    await teardownServerTestEnvironment(testEnv);
  });

  it("should trace a generateText call", async () => {
    const testParams = {
      modelName: "gpt-4o-mini",
      maxTokens: 50,
      prompt: "Invent a new holiday and describe its traditions.",
      functionId: "test-vercel-v7-generate-text",
      userId: "some-user-id",
      sessionId: "some-session-id",
      metadata: {
        something: "custom",
        someOtherThing: "other-value",
      },
      tags: ["vercel", "openai", "ai-sdk-v7"],
    };

    const {
      modelName,
      maxTokens,
      prompt,
      functionId,
      userId,
      sessionId,
      metadata,
      tags,
    } = testParams;

    const [result, span] = await withTrace({
      functionId,
      traceAttributes: { userId, sessionId, metadata, tags },
      run: () =>
        generateText({
          model: openai(modelName),
          maxOutputTokens: maxTokens,
          prompt,
          runtimeContext: runtimeContext({
            feature: "generate-text",
          }),
          telemetry: telemetry(functionId),
        }),
    });

    expect(result.text).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    expectTraceAttributes(observations, {
      userId,
      sessionId,
      metadata,
      tags,
    });

    const generations = expectGenerationBasics({
      observations,
      modelName,
      maxTokens,
    });

    expect(
      generations.some(
        (generation) =>
          (generation.metadata as Record<string, unknown> | undefined)
            ?.feature === "generate-text",
      ),
    ).toBe(true);
  }, 10_000);

  it("should work with toolCalls", async () => {
    const testParams = {
      functionId: "test-vercel-v7-tool-call",
      modelName: "gpt-4o-mini",
      maxTokens: 512,
      prompt: "What is the weather in San Francisco?",
      userId: "some-user-id",
      sessionId: "some-session-id",
      metadata: {
        something: "custom",
        someOtherThing: "other-value",
      },
      tags: ["vercel", "openai", "ai-sdk-v7"],
    };

    const {
      modelName,
      maxTokens,
      prompt,
      functionId,
      userId,
      sessionId,
      metadata,
      tags,
    } = testParams;

    const [result, span] = await withTrace({
      functionId,
      traceAttributes: { userId, sessionId, metadata, tags },
      run: () =>
        generateText({
          model: openai(modelName),
          maxOutputTokens: maxTokens,
          prompt,
          tools: {
            weather: weatherTool,
          },
          toolChoice: {
            type: "tool",
            toolName: "weather",
          },
          runtimeContext: runtimeContext({
            feature: "tool-call",
          }),
          telemetry: telemetry(functionId),
        }),
    });

    expect(result.text).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    expectTraceAttributes(observations, {
      userId,
      sessionId,
      metadata,
      tags,
    });

    expectGenerationBasics({
      observations,
      modelName,
      maxTokens,
    });
  }, 10_000);

  it("should trace a streamText call", async () => {
    const testParams = {
      functionId: "test-vercel-v7-stream-text",
      modelName: "gpt-4o-mini",
      maxTokens: 512,
      prompt: "Invent a new holiday and describe its traditions.",
      userId: "some-user-id",
      sessionId: "some-session-id",
      metadata: {
        something: "custom",
        someOtherThing: "other-value",
      },
      tags: ["vercel", "openai", "ai-sdk-v7"],
    };

    const {
      modelName,
      maxTokens,
      prompt,
      functionId,
      userId,
      sessionId,
      metadata,
      tags,
    } = testParams;

    const [result, span] = await withTrace({
      functionId,
      traceAttributes: { userId, sessionId, metadata, tags },
      run: async () => {
        const stream = streamText({
          model: openai(modelName),
          maxOutputTokens: maxTokens,
          prompt,
          runtimeContext: runtimeContext({
            feature: "stream-text",
          }),
          telemetry: telemetry(functionId),
        });

        let text = "";

        for await (const chunk of stream.textStream) {
          text += chunk;
        }

        return text;
      },
    });

    expect(result).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    expectTraceAttributes(observations, {
      userId,
      sessionId,
      metadata,
      tags,
    });

    expectGenerationBasics({
      observations,
      modelName,
      maxTokens,
    });
  }, 20_000);

  it("should trace a embed call", async () => {
    const testParams = {
      modelName: "text-embedding-3-small",
      functionId: "test-vercel-v7-embed",
      userId: "some-user-id",
      sessionId: "some-session-id",
      metadata: {
        something: "custom",
        someOtherThing: "other-value",
      },
      tags: ["vercel", "openai", "ai-sdk-v7"],
    };

    const { modelName, functionId, userId, sessionId, metadata, tags } =
      testParams;

    const [result, span] = await withTrace({
      functionId,
      traceAttributes: { userId, sessionId, metadata, tags },
      run: () =>
        embed({
          model: openai.embedding(modelName),
          value: "sunny day at the beach",
          telemetry: telemetry(functionId),
        }),
    });

    expect(result.embedding).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    expectTraceAttributes(observations, {
      userId,
      sessionId,
      metadata,
      tags,
    });

    const embeddingObservation = observations.find(
      (observation) => observation.type === "EMBEDDING",
    );

    expect(embeddingObservation).toBeDefined();
    expect(embeddingObservation!.model).toContain(modelName);
  }, 10_000);

  it("should trace a streamText call with linked prompts", async () => {
    const promptName = randomUUID();

    await langfuseClient.prompt.create({
      name: promptName,
      type: "text",
      prompt: "Invent a new holiday and describe its traditions.",
      labels: ["production"],
    });

    const fetchedPrompt = await langfuseClient.prompt.get(promptName);

    const testParams = {
      functionId: "test-vercel-v7-stream-text-prompt",
      modelName: "gpt-4o-mini",
      maxTokens: 512,
      prompt: fetchedPrompt.prompt,
      userId: "some-user-id",
      sessionId: "some-session-id",
      metadata: {
        something: "custom",
        someOtherThing: "other-value",
      },
      tags: ["vercel", "openai", "ai-sdk-v7"],
    };

    const {
      modelName,
      maxTokens,
      prompt,
      functionId,
      userId,
      sessionId,
      metadata,
      tags,
    } = testParams;

    const [result, span] = await withTrace({
      functionId,
      traceAttributes: { userId, sessionId, metadata, tags },
      run: async () => {
        const stream = streamText({
          model: openai(modelName),
          maxOutputTokens: maxTokens,
          prompt,
          runtimeContext: runtimeContext({
            langfusePrompt: {
              name: fetchedPrompt.name,
              version: fetchedPrompt.version,
              isFallback: fetchedPrompt.isFallback,
            },
          }),
          telemetry: telemetry(functionId),
        });

        let text = "";

        for await (const chunk of stream.textStream) {
          text += chunk;
        }

        return text;
      },
    });

    expect(result).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    expectTraceAttributes(observations, {
      userId,
      sessionId,
      metadata,
      tags,
    });

    const generations = expectGenerationBasics({
      observations,
      modelName,
      maxTokens,
    });

    const promptLinkedGeneration = generations.find(
      (generation) => generation.promptName === promptName,
    );

    expect(promptLinkedGeneration?.promptName).toBe(promptName);
    expect(promptLinkedGeneration?.promptVersion).toBe(fetchedPrompt.version);
  }, 20_000);

  it("should trace a call with file attachment", async () => {
    const attachmentPath = "tests/static/bitcoin.pdf";
    const attachment = await fs.readFile(attachmentPath);
    const attachmentBase64 = attachment.toString("base64");

    const [result, span] = await withTrace({
      functionId: "test-vercel-v7-file-attachment",
      run: () =>
        generateText({
          model: openai("gpt-6-luna"),
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "Give me a summary" },
                {
                  type: "file",
                  mediaType: "application/pdf",
                  data: attachmentBase64,
                },
              ],
            },
          ],
          providerOptions: {
            openai: {
              // @ai-sdk/openai does not detect gpt-6 models as reasoning models.
              forceReasoning: true,
              reasoningEffort: "none",
            },
          },
          telemetry: telemetry("test-vercel-v7-file-attachment"),
        }),
    });

    expect(result.text).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    const generations = observations.filter(
      (observation) => observation.type === "GENERATION",
    );

    expect(generations.length).toBeGreaterThan(0);

    const traceInput = JSON.stringify(observations);

    expect(traceInput).toMatch(
      /@@@langfuseMedia:type=application\/pdf\|id=.+\|source=bytes@@@/,
    );
    expect(traceInput).not.toContain(attachmentBase64);
  }, 90_000); // PDF summarization by the model regularly takes over 30s

  it("should trace a call with image", async () => {
    const imagePath = "tests/static/puton.jpg";
    const image = await fs.readFile(imagePath);
    const imageBase64 = image.toString("base64");

    const [result, span] = await withTrace({
      functionId: "test-vercel-v7-image",
      run: () =>
        generateText({
          model: openai("gpt-6-luna"),
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "Give me a summary" },
                { type: "image", mediaType: "image/jpeg", image: imageBase64 },
              ],
            },
          ],
          providerOptions: {
            openai: {
              // @ai-sdk/openai does not detect gpt-6 models as reasoning models.
              forceReasoning: true,
              reasoningEffort: "none",
            },
          },
          telemetry: telemetry("test-vercel-v7-image"),
        }),
    });

    expect(result.text).toBeDefined();

    await testEnv.spanProcessor.forceFlush();

    const traceId = span.traceId;
    const observations = await assertions.waitForObservations(traceId, {
      count: 2,
    });

    const generations = observations.filter(
      (observation) => observation.type === "GENERATION",
    );

    expect(generations.length).toBeGreaterThan(0);

    const traceInput = JSON.stringify(observations);

    expect(traceInput).toMatch(
      /@@@langfuseMedia:type=image\/jpeg\|id=.+\|source=bytes@@@/,
    );
    expect(traceInput).not.toContain(imageBase64);
  });
});
