import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

import type OpenAI from "openai";

/**
 * Local stand-in for the OpenAI API, covering the calls the e2e suite makes.
 *
 * The e2e tests check what the SDK records in Langfuse about a model call, not
 * what the model says. Replies are therefore derived from the request, and
 * anything the stub does not implement is rejected instead of guessed at.
 */

type ChatRequest = OpenAI.Chat.ChatCompletionCreateParams;
type ResponsesRequest = OpenAI.Responses.ResponseCreateParams;
type EmbeddingRequest = OpenAI.EmbeddingCreateParams;
type JsonSchema = Record<string, any>;
type FunctionCall = { name: string; arguments: string };

/** Requested model to the snapshot OpenAI reports back in the response. */
const MODELS: Record<string, string> = {
  "gpt-4.1": "gpt-4.1-2025-04-14",
  "gpt-4o": "gpt-4o-2024-08-06",
  "gpt-4o-mini": "gpt-4o-mini-2024-07-18",
  "gpt-6-luna": "gpt-6-luna",
  "gpt-6.1-terra": "gpt-6.1-terra",
  "text-embedding-3-small": "text-embedding-3-small",
};

const EMBEDDING_DIMENSIONS = 1536;

class StubError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}

export async function startOpenAIStub(): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = createServer((request, response) => {
    handleRequest(request, response).catch((error: unknown) => {
      if (response.headersSent) {
        response.destroy(error as Error);
        return;
      }

      // Never 5xx: the OpenAI clients would retry it and hide the cause.
      const status = error instanceof StubError ? error.status : 400;
      sendJson(response, status, {
        error: {
          message: error instanceof Error ? error.message : String(error),
          type: "invalid_request_error",
          param: null,
          code: error instanceof StubError ? error.code : null,
        },
      });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const route = `${request.method} ${request.url}`;
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");

  switch (route) {
    case "POST /v1/chat/completions":
      return handleChat(body, response);
    case "POST /v1/responses":
      return handleResponses(body, response);
    case "POST /v1/embeddings":
      return handleEmbeddings(body, response);
    default:
      throw notImplemented(route);
  }
}

// Chat Completions

function handleChat(body: ChatRequest, response: ServerResponse): void {
  const model = resolveModel(body.model);
  const prompt = lastUserText(body.messages);
  const call = chatFunctionCall(body, prompt);
  const legacyCall = call && body.functions ? call : undefined;
  const toolCall =
    call && !legacyCall
      ? { id: newId("call_"), type: "function" as const, function: call }
      : undefined;
  const content = call ? null : chatText(body, prompt);
  // OpenAI reports "stop" when a specific function or tool was forced.
  const finishReason =
    call && (body.tool_choice ?? "auto") === "auto" && !legacyCall
      ? "tool_calls"
      : "stop";
  const usage = {
    prompt_tokens: countTokens(body.messages),
    completion_tokens: countTokens(content ?? call),
    total_tokens: countTokens(body.messages) + countTokens(content ?? call),
  };
  const base = { id: newId("chatcmpl-"), created: nowInSeconds(), model };

  if (!body.stream) {
    sendJson(response, 200, {
      ...base,
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content,
            refusal: null,
            ...(toolCall ? { tool_calls: [toolCall] } : {}),
            ...(legacyCall ? { function_call: legacyCall } : {}),
          },
          logprobs: null,
          finish_reason: finishReason,
        },
      ],
      usage,
    } satisfies OpenAI.Chat.ChatCompletion);
    return;
  }

  if (legacyCall) throw notImplemented("streamed function_call");

  const includeUsage = body.stream_options?.include_usage === true;
  const chunk = (
    choices: OpenAI.Chat.ChatCompletionChunk["choices"],
    chunkUsage: OpenAI.CompletionUsage | null = null,
  ) =>
    ({
      ...base,
      object: "chat.completion.chunk",
      choices,
      ...(includeUsage ? { usage: chunkUsage } : {}),
    }) satisfies OpenAI.Chat.ChatCompletionChunk;
  const delta = (
    value: OpenAI.Chat.ChatCompletionChunk.Choice.Delta,
    finish: OpenAI.Chat.ChatCompletionChunk.Choice["finish_reason"] = null,
  ) => chunk([{ index: 0, delta: value, finish_reason: finish }]);

  sendEvents(response, [
    ...(toolCall
      ? [
          delta({
            role: "assistant",
            content: null,
            tool_calls: [
              {
                index: 0,
                ...toolCall,
                function: { name: toolCall.function.name, arguments: "" },
              },
            ],
          }),
          ...splitText(toolCall.function.arguments).map((part) =>
            delta({
              tool_calls: [{ index: 0, function: { arguments: part } }],
            }),
          ),
        ]
      : [
          delta({ role: "assistant", content: "" }),
          ...splitText(content ?? "").map((part) => delta({ content: part })),
        ]),
    delta({}, finishReason),
    ...(includeUsage ? [chunk([], usage)] : []),
  ]);
}

function chatFunctionCall(
  body: ChatRequest,
  prompt: string,
): FunctionCall | undefined {
  if (body.functions?.length) {
    const choice = body.function_call ?? "auto";
    if (choice === "none") return undefined;

    return callFunction(
      body.functions,
      typeof choice === "object" ? choice.name : undefined,
      prompt,
    );
  }

  const choice = body.tool_choice ?? "auto";
  if (!body.tools?.length || choice === "none") return undefined;
  if (typeof choice === "object" && choice.type !== "function") {
    throw notImplemented(`tool_choice type "${choice.type}"`);
  }

  return callFunction(
    body.tools.map((tool) => {
      if (tool.type !== "function") {
        throw notImplemented(`tool type "${tool.type}"`);
      }
      return tool.function;
    }),
    typeof choice === "object" ? choice.function.name : undefined,
    prompt,
  );
}

function chatText(body: ChatRequest, prompt: string): string {
  const format = body.response_format;
  if (!format || format.type === "text") return reply(prompt);
  if (format.type !== "json_schema") {
    throw notImplemented(`response_format "${format.type}"`);
  }

  return JSON.stringify(sampleSchema(format.json_schema.schema ?? {}, prompt));
}

// Responses

function handleResponses(
  body: ResponsesRequest,
  response: ServerResponse,
): void {
  const model = resolveModel(String(body.model));
  const prompt =
    typeof body.input === "string"
      ? body.input
      : lastUserText((body.input ?? []) as { role?: string }[]);
  const call = responsesFunctionCall(body, prompt);

  if (body.text?.format && body.text.format.type !== "text") {
    throw notImplemented(`text.format "${body.text.format.type}"`);
  }

  const text = reply(prompt);
  const part = { type: "output_text", text, annotations: [] };
  const item = call
    ? {
        type: "function_call",
        id: newId("fc_"),
        call_id: newId("call_"),
        status: "completed",
        ...call,
      }
    : {
        type: "message",
        id: newId("msg_"),
        role: "assistant",
        status: "completed",
        content: [part],
      };
  const inputTokens = countTokens(body.input);
  const outputTokens = countTokens(call ?? text);
  const pending = {
    id: newId("resp_"),
    object: "response",
    created_at: nowInSeconds(),
    status: "in_progress",
    error: null,
    incomplete_details: null,
    instructions: body.instructions ?? null,
    max_output_tokens: body.max_output_tokens ?? null,
    model,
    output: [] as unknown[],
    parallel_tool_calls: true,
    tool_choice: body.tool_choice ?? "auto",
    tools: body.tools ?? [],
    usage: null as unknown,
  };
  const completed = {
    ...pending,
    status: "completed",
    output: [item],
    usage: {
      input_tokens: inputTokens,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: outputTokens,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: inputTokens + outputTokens,
    },
  };

  if (!body.stream) {
    sendJson(response, 200, completed);
    return;
  }

  if (call) throw notImplemented("streamed Responses API function calls");

  const position = { item_id: item.id, output_index: 0, content_index: 0 };
  const events = [
    { type: "response.created", response: pending },
    { type: "response.in_progress", response: pending },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: { ...item, status: "in_progress", content: [] },
    },
    {
      type: "response.content_part.added",
      ...position,
      part: { ...part, text: "" },
    },
    ...splitText(text).map((delta) => ({
      type: "response.output_text.delta",
      ...position,
      delta,
    })),
    { type: "response.output_text.done", ...position, text },
    { type: "response.content_part.done", ...position, part },
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response: completed },
  ];
  sendEvents(
    response,
    events.map((event, index) => ({ ...event, sequence_number: index })),
  );
}

function responsesFunctionCall(
  body: ResponsesRequest,
  prompt: string,
): FunctionCall | undefined {
  const choice = body.tool_choice ?? "auto";
  if (!body.tools?.length || choice === "none") return undefined;
  if (typeof choice === "object" && choice.type !== "function") {
    throw notImplemented(`tool_choice type "${choice.type}"`);
  }

  return callFunction(
    body.tools.map((tool) => {
      if (tool.type !== "function") {
        throw notImplemented(`tool type "${tool.type}"`);
      }
      return { name: tool.name, parameters: tool.parameters ?? {} };
    }),
    typeof choice === "object" ? choice.name : undefined,
    prompt,
  );
}

// Embeddings

function handleEmbeddings(
  body: EmbeddingRequest,
  response: ServerResponse,
): void {
  if (body.encoding_format && body.encoding_format !== "float") {
    throw notImplemented(`encoding_format "${body.encoding_format}"`);
  }

  const model = resolveModel(body.model);
  const inputs = Array.isArray(body.input) ? body.input : [body.input];
  const tokens = countTokens(body.input);

  sendJson(response, 200, {
    object: "list",
    model,
    data: inputs.map((_, index) => ({
      object: "embedding",
      index,
      embedding: new Array<number>(EMBEDDING_DIMENSIONS).fill(
        1 / Math.sqrt(EMBEDDING_DIMENSIONS),
      ),
    })),
    usage: { prompt_tokens: tokens, total_tokens: tokens },
  } satisfies OpenAI.CreateEmbeddingResponse);
}

// Shared

function resolveModel(model: string): string {
  const snapshot = MODELS[model];
  if (!snapshot) {
    throw new StubError(
      404,
      `The model \`${model}\` does not exist or you do not have access to it.`,
      "model_not_found",
    );
  }

  return snapshot;
}

function callFunction(
  functions: { name: string; parameters?: JsonSchema }[],
  forcedName: string | undefined,
  prompt: string,
): FunctionCall {
  const target = forcedName
    ? functions.find(({ name }) => name === forcedName)
    : functions[0];
  if (!target) {
    throw new StubError(400, `Function '${forcedName}' was not provided.`);
  }

  return {
    name: target.name,
    arguments: JSON.stringify(sampleSchema(target.parameters ?? {}, prompt)),
  };
}

/** Builds a value that satisfies the schema, using the prompt for strings. */
function sampleSchema(schema: JsonSchema, prompt: string): unknown {
  if (schema.enum) return schema.enum[0];

  switch (schema.type) {
    case "object":
      return Object.fromEntries(
        Object.entries<JsonSchema>(schema.properties ?? {}).map(
          ([key, property]) => [key, sampleSchema(property, prompt)],
        ),
      );
    case "array":
      return [sampleSchema(schema.items ?? { type: "string" }, prompt)];
    case "string":
      return prompt;
    case "integer":
    case "number":
      return 1;
    case "boolean":
      return true;
    default:
      throw notImplemented(`JSON schema ${JSON.stringify(schema)}`);
  }
}

function lastUserText(
  messages: readonly { role?: string; content?: unknown }[],
): string {
  const message =
    messages.filter(({ role }) => role === "user").at(-1) ?? messages.at(-1);
  if (typeof message?.content === "string") return message.content;
  if (!Array.isArray(message?.content)) return "";

  return message.content
    .map((part: { text?: string }) => part.text ?? "")
    .join("");
}

function reply(prompt: string): string {
  return `This is a stubbed model reply, generated without calling OpenAI, to: ${prompt}`;
}

function splitText(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [];
}

function countTokens(value: unknown): number {
  return Math.ceil((JSON.stringify(value) ?? "").length / 4);
}

function newId(prefix: string): string {
  return prefix + randomUUID().replaceAll("-", "");
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function notImplemented(what: string): StubError {
  return new StubError(
    400,
    `The e2e OpenAI stub does not implement ${what}. Extend tests/e2e/helpers/openaiStub.ts.`,
  );
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function sendEvents(response: ServerResponse, events: object[]): void {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of events) {
    response.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  response.end("data: [DONE]\n\n");
}
