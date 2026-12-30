import { inject } from "vitest";

if (process.env.LANGFUSE_E2E_LIVE_PROVIDERS === "true") {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("Live provider e2e tests need OPENAI_API_KEY to be set.");
  }
} else {
  // Overrides a real key and base URL from the environment or .env, so the
  // default e2e run can never reach OpenAI.
  process.env.OPENAI_BASE_URL = inject("openaiStubBaseUrl");
  process.env.OPENAI_API_KEY = "sk-stub";
}
