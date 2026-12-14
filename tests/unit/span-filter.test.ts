import { LANGFUSE_TRACER_NAME } from "@langfuse/core";
import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";

import {
  isDefaultExportSpan,
  isGenAISpan,
  isKnownLLMInstrumentor,
  isLangfuseSpan,
} from "@langfuse/otel";

function createTestSpan(params?: {
  instrumentationScopeName?: string;
  attributes?: Record<string, unknown>;
}): ReadableSpan {
  return {
    name: "test-span",
    attributes: params?.attributes ?? {},
    instrumentationScope: {
      name: params?.instrumentationScopeName ?? "unknown.instrumentation",
      version: undefined,
      schemaUrl: undefined,
    },
  } as unknown as ReadableSpan;
}

describe("span-filter", () => {
  it("matches Langfuse spans", () => {
    const span = createTestSpan({
      instrumentationScopeName: LANGFUSE_TRACER_NAME,
    });

    expect(isLangfuseSpan(span)).toBe(true);
    expect(isDefaultExportSpan(span)).toBe(true);
  });

  it("matches spans with gen_ai attributes", () => {
    const span = createTestSpan({
      instrumentationScopeName: "custom.instrumentation",
      attributes: {
        "gen_ai.request.model": "gpt-4.1",
      },
    });

    expect(isGenAISpan(span)).toBe(true);
    expect(isDefaultExportSpan(span)).toBe(true);
  });

  it("matches known exact instrumentation scopes", () => {
    const span = createTestSpan({
      instrumentationScopeName: "haystack",
    });

    expect(isKnownLLMInstrumentor(span)).toBe(true);
    expect(isDefaultExportSpan(span)).toBe(true);
  });

  it("matches known instrumentation scope prefixes with boundary-safe checks", () => {
    const span = createTestSpan({
      instrumentationScopeName: "openinference.instrumentation.agno.agent",
    });

    expect(isKnownLLMInstrumentor(span)).toBe(true);
    expect(isDefaultExportSpan(span)).toBe(true);
  });

  it.each([
    "opentelemetry.instrumentation.openai",
    "opentelemetry.instrumentation.openai_v2",
    "opentelemetry.instrumentation.aws_bedrock",
    "opentelemetry.instrumentation.bedrock",
    "opentelemetry.instrumentation.vertex_ai",
    "opentelemetry.instrumentation.vertexai",
    "opentelemetry.instrumentation.gemini",
    "opentelemetry.instrumentation.google_genai",
    "opentelemetry.instrumentation.google_generativeai",
  ])(
    "matches late-attribute GenAI instrumentation scope %s",
    (instrumentationScopeName) => {
      const span = createTestSpan({ instrumentationScopeName });

      expect(isKnownLLMInstrumentor(span)).toBe(true);
      expect(isDefaultExportSpan(span)).toBe(true);
    },
  );

  it("does not match prefix boundary false positives", () => {
    const span = createTestSpan({
      instrumentationScopeName: "openinference2.instrumentation.agno.agent",
    });

    expect(isKnownLLMInstrumentor(span)).toBe(false);
    expect(isDefaultExportSpan(span)).toBe(false);
  });

  it("keeps ai exact-only (does not match ai.*)", () => {
    const span = createTestSpan({
      instrumentationScopeName: "ai.something",
    });

    expect(isKnownLLMInstrumentor(span)).toBe(false);
    expect(isDefaultExportSpan(span)).toBe(false);
  });

  it("rejects unknown instrumentation scopes", () => {
    const span = createTestSpan({
      instrumentationScopeName: "unknown.instrumentation",
    });

    expect(isKnownLLMInstrumentor(span)).toBe(false);
    expect(isDefaultExportSpan(span)).toBe(false);
  });

  it("exports MCP SDK v2 tools/call and prompts/get spans while filtering protocol-only spans", () => {
    const toolCallSpan = createTestSpan({
      instrumentationScopeName: "@modelcontextprotocol/server",
      attributes: {
        "mcp.method.name": "tools/call",
        "mcp.protocol.version": "2025-11-25",
        "gen_ai.operation.name": "execute_tool",
        "gen_ai.tool.name": "get-weather",
      },
    });
    const promptGetSpan = createTestSpan({
      instrumentationScopeName: "@modelcontextprotocol/server",
      attributes: {
        "mcp.method.name": "prompts/get",
        "gen_ai.prompt.name": "summarize",
      },
    });
    const toolsListSpan = createTestSpan({
      instrumentationScopeName: "@modelcontextprotocol/server",
      attributes: {
        "mcp.method.name": "tools/list",
        "mcp.protocol.version": "2025-11-25",
      },
    });

    expect(isDefaultExportSpan(toolCallSpan)).toBe(true);
    expect(isDefaultExportSpan(promptGetSpan)).toBe(true);
    expect(isDefaultExportSpan(toolsListSpan)).toBe(false);
  });
});
