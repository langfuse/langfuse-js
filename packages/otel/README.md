![GitHub Banner](https://github.com/user-attachments/assets/5810ae13-15d6-4b60-afd2-927adc501861)

# @langfuse/otel

[Langfuse](https://langfuse.com) is the open-source LLM engineering platform: tracing & evaluation for LLM and agent applications, prompt management, datasets & experiments, and evaluation (scores). This package provides the **`LangfuseSpanProcessor`** — the OpenTelemetry span processor that exports spans to Langfuse with smart filtering, masking, and media upload. Register it with any OTel setup and spans from [`@langfuse/tracing`](https://www.npmjs.com/package/@langfuse/tracing), the Vercel AI SDK, or any other GenAI instrumentation are sent to Langfuse. Prompt management, datasets/experiments, and evals/scores live in [`@langfuse/client`](https://www.npmjs.com/package/@langfuse/client).

> [!IMPORTANT]
> This is the current SDK generation (`@langfuse/*` scoped packages). The unscoped `langfuse` npm package is the legacy v3 SDK — for new integrations use `@langfuse/tracing` + `@langfuse/otel`. Migration guides: [v3 → v4](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v3-to-v4), [v4 → v5](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v4-to-v5).

## Install

```bash
npm install @langfuse/otel @opentelemetry/sdk-node
```

Works with OpenTelemetry JS SDK 2.x (`@opentelemetry/sdk-trace` 2.9 or later) and 3.x.

If a peer isn't pinned in your app, npm installs its newest version, which is 3.x. 3.x packages need `@opentelemetry/api` 1.10, so on SDK 2.x the install fails with `ERESOLVE`. Pin the OpenTelemetry packages to the 2.x line:

```bash
npm install @langfuse/otel @opentelemetry/api@~1.9 @opentelemetry/core@^2 @opentelemetry/sdk-trace@^2.9 "@opentelemetry/exporter-trace-otlp-http@<0.300" "@opentelemetry/otlp-exporter-base@<0.300"
```

See the [upgrade guide](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v5-to-v6#opentelemetry-sdk).

## Environment variables

```bash
LANGFUSE_PUBLIC_KEY="pk-lf-..."
LANGFUSE_SECRET_KEY="sk-lf-..."
LANGFUSE_BASE_URL="https://cloud.langfuse.com" # 🇪🇺 EU region. 🇺🇸 US: https://us.cloud.langfuse.com
```

The batch byte limit applies to the final serialized OTLP/HTTP JSON request
before compression. If a batch exceeds the limit, the entire batch is dropped;
it is not split, retried, or truncated. Invalid values fall back to 64 MiB with
a warning. Set the limit to a positive decimal safe integer; surrounding
whitespace is ignored. Custom exporters passed to `LangfuseSpanProcessor`
bypass this limit because they may use a different wire format or transport.
The limit is approximate: it is compared against the batch's character
count, which is never larger than the request, so a batch that fits is never
dropped, but a sent request can be somewhat larger than the limit.

Span exports are gzip-compressed by default on Node.js and Bun. To send
uncompressed requests, set the `compression: "none"` option,
`LANGFUSE_OTEL_COMPRESSION="none"`, or `OTEL_EXPORTER_OTLP_TRACES_COMPRESSION` /
`OTEL_EXPORTER_OTLP_COMPRESSION` to `"none"`.

## Quickstart

```typescript
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { NodeSDK } from "@opentelemetry/sdk-node";

export const langfuseSpanProcessor = new LangfuseSpanProcessor();

const sdk = new NodeSDK({
  spanProcessors: [langfuseSpanProcessor],
});

sdk.start();
```

By default the processor exports Langfuse SDK spans, spans with `gen_ai.*`/`ai.*` attributes, and spans from known LLM instrumentation libraries — pass `shouldExportSpan` to override.

**Serverless / short-lived environments** (Vercel, AWS Lambda, Cloudflare Workers, edge): pass `exportMode: "immediate"` so spans are not held in a batch, and `await langfuseSpanProcessor.forceFlush()` before the function instance is frozen or terminated (e.g. inside Vercel's `after()` or the platform's `waitUntil()`). Spans still buffered when the process exits are lost. With OpenTelemetry JS SDK 3.x, `forceFlush()` rejects if an export failed, in both export modes.

## Skills

Attach available skills to spans to display them on generation observations in Langfuse.

```typescript
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { discoverSkills } from "@langfuse/otel/node";
import { propagateAttributes } from "@langfuse/tracing";

export const langfuseSpanProcessor = new LangfuseSpanProcessor({
  skills: { available: await discoverSkills({ dir: ".agents/skills" }) },
});

await propagateAttributes({ attachSkills: true }, () => runAgent());
```

The discovery helper reads `langfuse-skills.lock` from the configured directory or working directory and supports Node.js, Bun, and Deno through `node:fs`.

## Packages

| Package                                                                                             | NPM                                                                                                                       | Description                                                       | Environments |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------ |
| [@langfuse/tracing](https://github.com/langfuse/langfuse-js/tree/main/packages/tracing)             | [![NPM](https://img.shields.io/npm/v/@langfuse/tracing.svg)](https://www.npmjs.com/package/@langfuse/tracing)             | OpenTelemetry-based tracing instrumentation                       | Node.js 22+  |
| [@langfuse/otel](https://github.com/langfuse/langfuse-js/tree/main/packages/otel)                   | [![NPM](https://img.shields.io/npm/v/@langfuse/otel.svg)](https://www.npmjs.com/package/@langfuse/otel)                   | `LangfuseSpanProcessor` to export OpenTelemetry spans to Langfuse | Node.js 22+  |
| [@langfuse/client](https://github.com/langfuse/langfuse-js/tree/main/packages/client)               | [![NPM](https://img.shields.io/npm/v/@langfuse/client.svg)](https://www.npmjs.com/package/@langfuse/client)               | Prompt management, datasets, experiments, scores, full REST API   | Universal JS |
| [@langfuse/openai](https://github.com/langfuse/langfuse-js/tree/main/packages/openai)               | [![NPM](https://img.shields.io/npm/v/@langfuse/openai.svg)](https://www.npmjs.com/package/@langfuse/openai)               | `observeOpenAI` wrapper for tracing the OpenAI SDK                | Universal JS |
| [@langfuse/langchain](https://github.com/langfuse/langfuse-js/tree/main/packages/langchain)         | [![NPM](https://img.shields.io/npm/v/@langfuse/langchain.svg)](https://www.npmjs.com/package/@langfuse/langchain)         | `CallbackHandler` for LangChain / LangGraph tracing               | Universal JS |
| [@langfuse/vercel-ai-sdk](https://github.com/langfuse/langfuse-js/tree/main/packages/vercel-ai-sdk) | [![NPM](https://img.shields.io/npm/v/@langfuse/vercel-ai-sdk.svg)](https://www.npmjs.com/package/@langfuse/vercel-ai-sdk) | Telemetry integration for Vercel AI SDK v7                        | Universal JS |
| [@langfuse/browser](https://github.com/langfuse/langfuse-js/tree/main/packages/browser)             | [![NPM](https://img.shields.io/npm/v/@langfuse/browser.svg)](https://www.npmjs.com/package/@langfuse/browser)             | Browser score ingestion with public-key auth                      | Browser      |
| [@langfuse/core](https://github.com/langfuse/langfuse-js/tree/main/packages/core)                   | [![NPM](https://img.shields.io/npm/v/@langfuse/core.svg)](https://www.npmjs.com/package/@langfuse/core)                   | Shared core: generated API client, logger, utilities              | Universal JS |

## Documentation

- Docs: https://langfuse.com/docs/observability/sdk/overview
- Vercel AI SDK / Next.js guide: https://langfuse.com/integrations/frameworks/vercel-ai-sdk
- Reference: https://js.reference.langfuse.com
- LLM/agent-readable docs index: https://langfuse.com/llms.txt

## License

[MIT](https://github.com/langfuse/langfuse-js/blob/main/LICENSE)
