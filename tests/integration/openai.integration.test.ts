import { setImmediate } from "node:timers/promises";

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

  const params = {
    model: "gpt-test",
    messages: [{ role: "user" as const, content: "Hi" }],
  };

  function createClient(fetch: () => Promise<Response>) {
    return observeOpenAI(new OpenAI({ apiKey: "test", fetch }));
  }

  async function exportedSpan() {
    await waitForSpanExport(testEnv.mockExporter, 1);
    const spans = testEnv.mockExporter.exportedSpans;
    expect(spans).toHaveLength(1);
    return spans[0];
  }

  function createRequest(response: Response) {
    const fetch = vi.fn(async () => response);
    const request = createClient(fetch).chat.completions.create(params);
    return { request, fetch };
  }

  function completionResponse() {
    return Response.json(
      {
        id: "chatcmpl-test",
        model: "gpt-test",
        choices: [{ message: { role: "assistant", content: "Hello" } }],
        usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
      },
      { headers: { "x-request-id": "req_test" } },
    );
  }

  it("shares the traced completion between await and withResponse()", async () => {
    const response = completionResponse();
    const { request, fetch } = createRequest(response);
    const [result, data] = await Promise.all([request.withResponse(), request]);
    expect(result.data).toBe(data);
    expect(result.response).toBe(response);
    expect(result.request_id).toBe("req_test");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      (await exportedSpan()).attributes[
        LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT
      ],
    ).toContain("Hello");
  });

  it("leaves the body readable for asResponse()", async () => {
    const response = Response.json({ message: "raw" });
    const { request } = createRequest(response);
    await setImmediate();
    const raw = await request.asResponse();
    expect(raw).toBe(response);
    expect(raw.bodyUsed).toBe(false);
    expect(await raw.json()).toEqual({ message: "raw" });
    await exportedSpan();
  });

  it("propagates parse errors from withResponse() and ends one generation", async () => {
    const { request } = createRequest(
      new Response("{", { headers: { "content-type": "application/json" } }),
    );
    await expect(request.withResponse()).rejects.toThrow();
    expect(
      (await exportedSpan()).attributes[
        LangfuseOtelSpanAttributes.OBSERVATION_LEVEL
      ],
    ).toBe("ERROR");
  });

  it("traces streamed completions returned by withResponse()", async () => {
    const chunk = { choices: [{ index: 0, delta: { content: "Hi" } }] };
    const response = new Response(
      `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    );
    const client = createClient(async () => response);
    const { data } = await client.chat.completions
      .create({
        ...params,
        stream: true,
      })
      .withResponse();
    expect(testEnv.mockExporter.exportedSpans).toHaveLength(0);
    const chunks = [];
    for await (const item of data) chunks.push(item);
    expect(chunks).toEqual([chunk]);
    expect(
      (await exportedSpan()).attributes[
        LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT
      ],
    ).toContain("Hi");
  });

  it("reports HTTP errors from asResponse() without parsing a completion", async () => {
    const { request } = createRequest(
      Response.json({ error: { message: "Invalid model" } }, { status: 400 }),
    );
    await expect(request.asResponse()).rejects.toMatchObject({ status: 400 });
    expect(
      (await exportedSpan()).attributes[
        LangfuseOtelSpanAttributes.OBSERVATION_LEVEL
      ],
    ).toBe("ERROR");
  });

  it.each(["await", "withResponse"] as const)(
    "records output and usage when %s runs after the response arrives",
    async (method) => {
      const { request } = createRequest(completionResponse());
      // Let the in-memory fetch settle before selecting a response helper.
      await setImmediate();
      const data =
        method === "await"
          ? await request
          : (await request.withResponse()).data;
      expect(data.choices[0].message.content).toBe("Hello");
      const { attributes } = await exportedSpan();
      expect(
        attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
      ).toContain("Hello");
      const usage =
        attributes[LangfuseOtelSpanAttributes.OBSERVATION_USAGE_DETAILS];
      expect(JSON.parse(String(usage))).toEqual({
        input: 2,
        output: 1,
        total: 3,
      });
    },
  );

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
