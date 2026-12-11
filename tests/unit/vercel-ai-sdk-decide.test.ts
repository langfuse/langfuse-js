import { LangfuseOtelSpanAttributes } from "@langfuse/core";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";

import { LangfuseVercelAiSdkIntegration } from "../../packages/vercel-ai-sdk/src/LangfuseVercelAiSdkIntegration.js";

// The event types come through the integration: tests resolve the root's older `ai`, which predates them.
type DecideStart = Parameters<
  LangfuseVercelAiSdkIntegration["experimental_onDecideStart"]
>[0];

describe("vercel-ai-sdk experimental_decide telemetry", () => {
  it("should trace a decision as a span with its runtime context as Langfuse metadata", () => {
    const exporter = new InMemorySpanExporter();
    const provider = new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    });
    const integration = new LangfuseVercelAiSdkIntegration({
      tracer: provider.getTracer("test"),
    });

    const start: DecideStart = {
      callId: "call-1",
      operationId: "ai.decide",
      provider: "test-provider",
      modelId: "test-decider",
      state: { reply: "yes" },
      questions: { approved: { type: "boolean", instructions: "Approved?" } },
      maxRetries: 0,
      functionId: "approval-check",
      runtimeContext: { feature: "approvals" },
      headers: undefined,
      providerOptions: {},
    };
    integration.experimental_onDecideStart(start);
    const modelStart = { ...start, operationId: "ai.decide.doDecide" as const };
    integration.experimental_onDecisionModelCallStart(modelStart);
    const result = {
      answers: { approved: { type: "boolean" as const, probability: 0.97 } },
      usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
      warnings: [],
      rounding: undefined,
      providerMetadata: undefined,
      response: { modelId: "test-decider", timestamp: new Date(0), id: "r1" },
    };
    integration.experimental_onDecisionModelCallEnd({
      ...modelStart,
      ...result,
    });
    integration.experimental_onDecideEnd({ ...start, ...result });

    const spans = exporter.getFinishedSpans();
    expect(spans).toHaveLength(2);
    const [model, decision] = spans;
    expect(model?.parentSpanContext?.spanId).toBe(
      decision?.spanContext().spanId,
    );
    expect(model?.attributes["gen_ai.usage.input_tokens"]).toBe(1);
    for (const span of spans) {
      expect(span.name).toBe("decide test-decider");
      expect(span.attributes["gen_ai.operation.name"]).toBe("decide");
      expect(
        span.attributes[
          `${LangfuseOtelSpanAttributes.OBSERVATION_METADATA}.feature`
        ],
      ).toBe('"approvals"');
    }
  });
});
