import type { TestProject } from "vitest/node";

import { startOpenAIStub } from "./openaiStub.js";

declare module "vitest" {
  export interface ProvidedContext {
    openaiStubBaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const stub = await startOpenAIStub();
  project.provide("openaiStubBaseUrl", stub.baseUrl);

  return stub.close;
}
