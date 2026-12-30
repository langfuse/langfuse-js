import { defineWorkspace } from "vitest/config";

// `pnpm test:e2e` runs every e2e file against a local OpenAI stub.
// `pnpm test:e2e:live` runs the files below, which call a model provider,
// against the real provider API instead.
const runLiveProviderTests = process.env.LANGFUSE_E2E_LIVE_PROVIDERS === "true";
const providerE2ETests = [
  "tests/e2e/experiments.e2e.test.ts",
  "tests/e2e/langchain.e2e.test.ts",
  "tests/e2e/openai.e2e.test.ts",
  "tests/e2e/vercel-ai-sdk-v7.e2e.test.ts",
];

export default defineWorkspace([
  {
    test: {
      name: "unit",
      environment: "happy-dom",
      include: ["tests/unit/**/*.test.ts"],
    },
    resolve: {
      alias: {
        "@langfuse/browser": new URL(
          "./packages/browser/src/index.ts",
          import.meta.url,
        ).pathname,
        "@langfuse/client": new URL(
          "./packages/client/src/index.ts",
          import.meta.url,
        ).pathname,
        "@langfuse/tracing": new URL(
          "./packages/tracing/src/index.ts",
          import.meta.url,
        ).pathname,
        "@langfuse/otel": new URL(
          "./packages/otel/src/index.ts",
          import.meta.url,
        ).pathname,
        "@langfuse/langchain": new URL(
          "./packages/langchain/src/index.ts",
          import.meta.url,
        ).pathname,
        "@langfuse/openai": new URL(
          "./packages/openai/src/index.ts",
          import.meta.url,
        ).pathname,
        "@langfuse/core": new URL(
          "./packages/core/src/index.ts",
          import.meta.url,
        ).pathname,
      },
    },
  },
  {
    test: {
      name: "integration",
      environment: "node",
      include: ["tests/integration/**/*.test.ts"],
      setupFiles: ["./vitest.setup.ts"],
    },
    resolve: {
      alias: {
        "@langfuse/browser": new URL(
          "./packages/browser/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/client": new URL(
          "./packages/client/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/tracing": new URL(
          "./packages/tracing/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/otel": new URL(
          "./packages/otel/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/langchain": new URL(
          "./packages/langchain/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/openai": new URL(
          "./packages/openai/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/vercel-ai-sdk": new URL(
          "./packages/vercel-ai-sdk/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/core": new URL(
          "./packages/core/dist/index.mjs",
          import.meta.url,
        ).pathname,
      },
    },
  },
  {
    test: {
      name: "e2e",
      environment: "node",
      include: runLiveProviderTests
        ? providerE2ETests
        : ["tests/e2e/**/*.test.ts"],
      globalSetup: runLiveProviderTests
        ? []
        : ["./tests/e2e/helpers/openaiGlobalSetup.ts"],
      setupFiles: ["./vitest.setup.ts", "./tests/e2e/helpers/openaiSetup.ts"],
      testTimeout: 30000, // Longer timeout for real HTTP calls
    },
    resolve: {
      alias: {
        "@langfuse/browser": new URL(
          "./packages/browser/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/client": new URL(
          "./packages/client/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/tracing": new URL(
          "./packages/tracing/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/otel": new URL(
          "./packages/otel/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/langchain": new URL(
          "./packages/langchain/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/openai": new URL(
          "./packages/openai/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/vercel-ai-sdk": new URL(
          "./packages/vercel-ai-sdk/dist/index.mjs",
          import.meta.url,
        ).pathname,
        "@langfuse/core": new URL(
          "./packages/core/dist/index.mjs",
          import.meta.url,
        ).pathname,
      },
    },
  },
]);
