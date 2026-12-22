import { LangfuseOtelSpanAttributes } from "@langfuse/core";
import { LangfuseVercelAiSdkIntegration } from "@langfuse/vercel-ai-sdk";
import { SpanStatusCode } from "@opentelemetry/api";
import {
  experimental_extract as extract,
  type Experimental_ExtractionModel,
} from "ai";
import { describe, it, expect, beforeEach, afterEach } from "vitest";

import {
  setupTestEnvironment,
  teardownTestEnvironment,
  waitForSpanExport,
  type TestEnvironment,
} from "./helpers/testSetup.js";

function mockExtractionModel(): Exclude<Experimental_ExtractionModel, string> {
  return {
    specificationVersion: "v4",
    provider: "mock-provider",
    modelId: "mock-extractor",
    supportedFieldTypes: ["text", "number"],
    doExtract: async () => ({
      answers: {
        product: { type: "text", value: "laptop", confidence: 0.9 },
        quantity: { type: "number", value: 2, confidence: 0.8 },
      },
      usage: { inputTokens: 12, outputTokens: 4 },
      warnings: [],
      response: { id: "resp-extract-1", modelId: "mock-extractor-v1" },
    }),
  };
}

describe("Vercel AI SDK integration", () => {
  let testEnv: TestEnvironment;

  beforeEach(async () => {
    testEnv = await setupTestEnvironment();
  });

  afterEach(async () => {
    await teardownTestEnvironment(testEnv);
  });

  it("should trace experimental_extract as an operation span with a nested model call span", async () => {
    const result = await extract({
      model: mockExtractionModel(),
      state: "I ordered two laptops last week.",
      fields: {
        product: { type: "text", instructions: "The product ordered" },
        quantity: { type: "number", instructions: "How many were ordered" },
      },
      runtimeContext: {
        feature: "order-intake",
        langfusePrompt: { name: "order-extraction", version: 3 },
      },
      telemetry: {
        functionId: "order-extraction",
        includeRuntimeContext: { feature: true, langfusePrompt: true },
        integrations: new LangfuseVercelAiSdkIntegration(),
      },
    });

    expect(result.answers.product).toMatchObject({ value: "laptop" });

    await waitForSpanExport(testEnv.mockExporter, 2, 2000);

    const spans = testEnv.mockExporter.exportedSpans;
    expect(spans).toHaveLength(2);
    expect(spans.every((span) => span.name === "extract mock-extractor")).toBe(
      true,
    );

    const operation = spans.find((span) => !span.parentSpanContext);
    const modelCall = spans.find(
      (span) =>
        span.parentSpanContext?.spanId === operation?.spanContext().spanId,
    );
    expect(operation).toBeDefined();
    expect(modelCall).toBeDefined();
    expect(modelCall?.spanContext().traceId).toBe(
      operation?.spanContext().traceId,
    );

    expect(operation?.attributes["gen_ai.operation.name"]).toBe("extract");
    expect(operation?.attributes["gen_ai.request.model"]).toBe(
      "mock-extractor",
    );
    expect(modelCall?.attributes["gen_ai.response.model"]).toBe(
      "mock-extractor-v1",
    );
    expect(modelCall?.attributes["gen_ai.usage.input_tokens"]).toBe(12);
    expect(modelCall?.attributes["gen_ai.usage.output_tokens"]).toBe(4);

    const featureKey = `${LangfuseOtelSpanAttributes.OBSERVATION_METADATA}.feature`;
    expect(operation?.attributes[featureKey]).toBe('"order-intake"');
    expect(modelCall?.attributes[featureKey]).toBe('"order-intake"');

    expect(
      modelCall?.attributes[LangfuseOtelSpanAttributes.OBSERVATION_PROMPT_NAME],
    ).toBe("order-extraction");
    expect(
      modelCall?.attributes[
        LangfuseOtelSpanAttributes.OBSERVATION_PROMPT_VERSION
      ],
    ).toBe(3);
    expect(
      operation?.attributes[LangfuseOtelSpanAttributes.OBSERVATION_PROMPT_NAME],
    ).toBeUndefined();
  });

  it("should record the error on both extract spans when the extraction model throws", async () => {
    const failure = new Error("extraction backend unavailable");

    await expect(
      extract({
        model: {
          ...mockExtractionModel(),
          doExtract: async () => {
            throw failure;
          },
        },
        state: "I ordered two laptops last week.",
        fields: {
          product: { type: "text", instructions: "The product ordered" },
        },
        telemetry: {
          functionId: "order-extraction",
          integrations: new LangfuseVercelAiSdkIntegration(),
        },
      }),
    ).rejects.toBe(failure);

    await waitForSpanExport(testEnv.mockExporter, 2, 2000);

    const spans = testEnv.mockExporter.exportedSpans;
    expect(spans).toHaveLength(2);

    const operation = spans.find((span) => !span.parentSpanContext);
    const modelCall = spans.find(
      (span) =>
        span.parentSpanContext?.spanId === operation?.spanContext().spanId,
    );
    expect(operation).toBeDefined();
    expect(modelCall).toBeDefined();
    expect(modelCall?.spanContext().traceId).toBe(
      operation?.spanContext().traceId,
    );

    for (const span of [operation, modelCall]) {
      expect(span?.status).toEqual({
        code: SpanStatusCode.ERROR,
        message: "extraction backend unavailable",
      });
      expect(span?.events).toEqual([
        expect.objectContaining({
          name: "exception",
          attributes: expect.objectContaining({
            "exception.type": "Error",
            "exception.message": "extraction backend unavailable",
          }),
        }),
      ]);
    }
  });
});
