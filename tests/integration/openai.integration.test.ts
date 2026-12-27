import { observeOpenAI } from "@langfuse/openai";
import { LangfuseOtelSpanAttributes } from "@langfuse/tracing";
import type { ReadableSpan } from "@opentelemetry/sdk-trace-base";
import OpenAI from "openai";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { SpanAssertions } from "./helpers/assertions.js";
import {
  setupTestEnvironment,
  teardownTestEnvironment,
  waitForSpanExport,
  type TestEnvironment,
} from "./helpers/testSetup.js";

const METADATA_PREFIX = `${LangfuseOtelSpanAttributes.OBSERVATION_METADATA}.`;

function manyKeys(count: number): Record<string, number> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`key${i}`, i]),
  );
}

function metadataKeys(span: ReadableSpan): string[] {
  return Object.keys(span.attributes)
    .filter((key) => key.startsWith(METADATA_PREFIX))
    .map((key) => key.slice(METADATA_PREFIX.length));
}

describe("OpenAI integration", () => {
  let testEnv: TestEnvironment;
  let assertions: SpanAssertions;

  beforeEach(async () => {
    testEnv = await setupTestEnvironment();
    assertions = new SpanAssertions(testEnv.mockExporter);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await teardownTestEnvironment(testEnv);
  });

  describe("Responses API output", () => {
    const message = {
      type: "message",
      id: "msg_1",
      role: "assistant",
      status: "completed",
      content: [{ type: "output_text", text: "Checking.", annotations: [] }],
    };
    const call = {
      type: "function_call",
      id: "fc_1",
      call_id: "call_lookup",
      name: "lookup",
      arguments: '{"id":"123"}',
      status: "completed",
    };
    const mcpCall = {
      type: "mcp_call",
      id: "mcp_1",
      server_label: "catalog",
      name: "lookup",
      arguments: '{"id":"123"}',
      output: '{"available":true}',
    };

    const emptyMcpResult = { ...mcpCall, output: "" };

    function clientWithResponse(response: Response) {
      return observeOpenAI(
        new OpenAI({ apiKey: "test", fetch: async () => response }),
        { generationName: "responses-output" },
      );
    }

    it.each([
      { name: "text only", output: [message], expected: "Checking." },
      { name: "function call only", output: [call], expected: call },
      {
        name: "text then call",
        output: [message, call],
        expected: [message, call],
      },
      {
        name: "call then text",
        output: [call, message],
        expected: [call, message],
      },
      {
        name: "MCP tool result and text",
        output: [mcpCall, message],
        expected: [mcpCall, message],
      },
      {
        name: "text then an empty MCP tool result",
        output: [message, emptyMcpResult],
        expected: [message, emptyMcpResult],
      },
      {
        name: "text with no MCP tool result",
        output: [{ ...mcpCall, output: null }, message],
        expected: "Checking.",
      },
    ])("records $name in the generation", async ({ output, expected }) => {
      const client = clientWithResponse(
        Response.json({
          id: "resp_1",
          object: "response",
          model: "gpt-test",
          output,
        }),
      );

      const result = await client.responses.create({
        model: "gpt-test",
        input: "Look it up",
      });
      expect(result.output).toEqual(output);
      await waitForSpanExport(testEnv.mockExporter, 1);
      const span = assertions.expectSpanWithName("responses-output");
      expect(
        span.attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
      ).toBe(
        typeof expected === "string" ? expected : JSON.stringify(expected),
      );
    });

    it("records the final output items from a streamed response", async () => {
      const output = [message, call];
      const event = {
        type: "response.completed",
        sequence_number: 0,
        response: {
          id: "resp_1",
          object: "response",
          model: "gpt-test",
          status: "completed",
          output,
        },
      };
      const client = clientWithResponse(
        new Response(
          `event: response.completed\ndata: ${JSON.stringify(event)}\n\n`,
          {
            headers: { "Content-Type": "text/event-stream" },
          },
        ),
      );

      const stream = await client.responses.create({
        model: "gpt-test",
        input: "Look it up",
        stream: true,
      });
      const received = [];
      for await (const chunk of stream) received.push(chunk);
      expect(received).toEqual([event]);
      await waitForSpanExport(testEnv.mockExporter, 1);
      const span = assertions.expectSpanWithName("responses-output");
      expect(
        span.attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
      ).toBe(JSON.stringify(output));
    });
  });

  it("should return the response when response metadata exceeds the attribute limit", async () => {
    const response = {
      id: "resp_1",
      model: "gpt-test",
      status: "completed",
      output_text: "hello",
    };
    const client = {
      responses: {
        create: async (_params: unknown) => response,
      },
    };

    const traced = observeOpenAI(client, {
      generationName: "openai-metadata-limit",
      generationMetadata: manyKeys(150),
    });

    await expect(
      traced.responses.create({ model: "gpt-test", input: "hi" }),
    ).resolves.toBe(response);

    await waitForSpanExport(testEnv.mockExporter, 1);

    const span = assertions.expectSpanWithName("openai-metadata-limit");
    expect(span.droppedAttributesCount).toBe(0);
    expect(metadataKeys(span)).not.toContain("status");
    expect(span.attributes[LangfuseOtelSpanAttributes.OBSERVATION_MODEL]).toBe(
      "gpt-test",
    );
  });

  it("should keep the generation output when generationMetadata exceeds the attribute limit", async () => {
    const response = {
      id: "resp_2",
      model: "gpt-test-2024",
      status: "completed",
      output_text: "hello",
    };
    const client = {
      responses: {
        create: async (_params: unknown) => response,
      },
    };

    const traced = observeOpenAI(client, {
      generationName: "openai-config-metadata-limit",
      generationMetadata: manyKeys(150),
    });

    await expect(
      traced.responses.create({ model: "gpt-test", input: "hi" }),
    ).resolves.toBe(response);

    await waitForSpanExport(testEnv.mockExporter, 1);

    const span = assertions.expectSpanWithName("openai-config-metadata-limit");
    expect(span.droppedAttributesCount).toBe(0);
    expect(metadataKeys(span)).not.toContain("status");
    expect(
      span.attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
    ).toBeDefined();
    expect(span.attributes[LangfuseOtelSpanAttributes.OBSERVATION_MODEL]).toBe(
      "gpt-test-2024",
    );
  });
});
