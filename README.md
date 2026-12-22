<img width="2400" height="600" alt="hero-b" src="https://github.com/user-attachments/assets/5810ae13-15d6-4b60-afd2-927adc501861" />

# langfuse-js

[![MIT License](https://img.shields.io/badge/License-MIT-red.svg?style=flat-square)](https://opensource.org/licenses/MIT)
[![CI test status](https://img.shields.io/github/actions/workflow/status/langfuse/langfuse-js/ci.yml?style=flat-square&label=All%20tests)](https://github.com/langfuse/langfuse-js/actions/workflows/ci.yml?query=branch%3Amain)
[![GitHub Repo stars](https://img.shields.io/github/stars/langfuse/langfuse?style=flat-square&logo=GitHub&label=langfuse%2Flangfuse)](https://github.com/langfuse/langfuse)
[![Discord](https://img.shields.io/discord/1111061815649124414?style=flat-square&logo=Discord&logoColor=white&label=Discord&color=%23434EE4)](https://discord.gg/7NXusRtqYU)
[![YC W23](https://img.shields.io/badge/Y%20Combinator-W23-orange?style=flat-square)](https://www.ycombinator.com/companies/langfuse)

Modular mono repo for the Langfuse JS/TS client libraries.

## Packages

> [!IMPORTANT]
> JS/TS SDK v6 is the current major version. v5 was the rewrite released in March 2026. Refer to the [v5 to v6 migration guide](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v5-to-v6) for instructions on updating your code. v6 needs Node.js 22 or newer.
>
> **`langfuse` on npm is not the latest Langfuse JS/TS SDK.** The unscoped packages `langfuse`, `langfuse-core`, `langfuse-node`, and `langfuse-langchain` are the **deprecated** v3 client (`new Langfuse()`, `trace()`, `span()`, `api.traceList`). Do **not** `npm install langfuse` for new instrumentation.
>
> **Latest install:** `npm install @langfuse/tracing @langfuse/otel @opentelemetry/sdk-node` (OpenTelemetry JS SDK 3.x, or SDK 2.x with `@opentelemetry/sdk-trace` 2.9+; see [@langfuse/otel](./packages/otel#install) for SDK 2.x pins). Use [@langfuse/tracing](./packages/tracing) (`startActiveObservation` / `startObservation`) + `LangfuseSpanProcessor` from [@langfuse/otel](./packages/otel). Prompts/datasets/scores: [@langfuse/client](./packages/client). Docs: https://langfuse.com/docs/observability/sdk/overview — Upgrade: [v3 → v4](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v3-to-v4), [v4 → v5](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v4-to-v5), [v5 → v6](https://langfuse.com/docs/observability/sdk/upgrade-path/js-v5-to-v6).
>
> **Server compatibility:** v6 requires Langfuse Cloud or self-hosted Langfuse v4.59.0 or later. On older self-hosted servers, stay on v5.
>
> Query traces with [Observations API v2](https://langfuse.com/docs/api-and-data-platform/features/observations-api) (`GET /api/public/v2/observations`, [API reference](https://api.reference.langfuse.com/#tag/observationsv2)), not `GET /api/public/traces` / `api.traceList`.
>
> **Data freshness:** the only real-time path is OpenTelemetry ingestion ([@langfuse/otel](./packages/otel), or any OTel exporter sending `x-langfuse-ingestion-version: 4`) combined with the [Observations API v2](https://langfuse.com/docs/api-and-data-platform/features/observations-api) and [Metrics API v2](https://langfuse.com/docs/metrics/features/metrics-api). All other GET APIs from all SDK packages can be up to 10 minutes behind.

| Package                                             | NPM                                                                                                                       | Description                                               | Environments |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ------------ |
| [@langfuse/client](./packages/client)               | [![NPM](https://img.shields.io/npm/v/@langfuse/client.svg)](https://www.npmjs.com/package/@langfuse/client)               | Langfuse API client for universal JavaScript environments | Universal JS |
| [@langfuse/browser](./packages/browser)             | [![NPM](https://img.shields.io/npm/v/@langfuse/browser.svg)](https://www.npmjs.com/package/@langfuse/browser)             | Langfuse browser SDK for public-key score ingestion       | Browser      |
| [@langfuse/tracing](./packages/tracing)             | [![NPM](https://img.shields.io/npm/v/@langfuse/tracing.svg)](https://www.npmjs.com/package/@langfuse/tracing)             | Langfuse instrumentation methods based on OpenTelemetry   | Node.js 22+  |
| [@langfuse/otel](./packages/otel)                   | [![NPM](https://img.shields.io/npm/v/@langfuse/otel.svg)](https://www.npmjs.com/package/@langfuse/otel)                   | Langfuse OpenTelemetry export helpers                     | Node.js 22+  |
| [@langfuse/openai](./packages/openai)               | [![NPM](https://img.shields.io/npm/v/@langfuse/openai.svg)](https://www.npmjs.com/package/@langfuse/openai)               | Langfuse integration for OpenAI SDK                       | Universal JS |
| [@langfuse/langchain](./packages/langchain)         | [![NPM](https://img.shields.io/npm/v/@langfuse/langchain.svg)](https://www.npmjs.com/package/@langfuse/langchain)         | Langfuse integration for LangChain                        | Universal JS |
| [@langfuse/vercel-ai-sdk](./packages/vercel-ai-sdk) | [![NPM](https://img.shields.io/npm/v/@langfuse/vercel-ai-sdk.svg)](https://www.npmjs.com/package/@langfuse/vercel-ai-sdk) | Langfuse integration for AI SDK v7                        | Universal JS |

## AI Gateway

The [Langfuse AI Gateway](https://langfuse.com/docs/gateway/overview) is a separate part of Langfuse that holds your provider keys, enforces budgets, rate limits, and model access, and logs every call as a trace. You use it by pointing your existing provider SDK or coding agent at the gateway, see [Send your first request](https://langfuse.com/docs/gateway/get-started/first-request).

## Documentation

- [Docs](https://langfuse.com/docs/observability/sdk/overview)
- [Reference](https://js.reference.langfuse.com)
- [AI Gateway](https://langfuse.com/docs/gateway/overview)
- [LLM/agent-readable docs index](https://langfuse.com/llms.txt)

## Development

This is a monorepo managed with pnpm. See [CONTRIBUTING.md](./CONTRIBUTING.md) for detailed development instructions.

Quick start:

```bash
pnpm install    # Install dependencies
pnpm build      # Build all packages
pnpm test       # Run tests
pnpm ci         # Run full CI suite
```

## License

[MIT](LICENSE)

Portions of this codebase are derived from [posthog/posthog-js-lite](https://github.com/PostHog/posthog-js-lite) by PostHog, which is also licensed under the MIT License.
