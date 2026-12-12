import { CallbackManager } from "@langchain/core/callbacks/manager";
import { DynamicTool } from "@langchain/core/tools";
import { CallbackHandler } from "@langfuse/langchain";
import { LangfuseOtelSpanAttributes } from "@langfuse/tracing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  setupTestEnvironment,
  teardownTestEnvironment,
  waitForSpanExport,
  type TestEnvironment,
} from "./helpers/testSetup.js";

describe("LangChain agent callback observations", () => {
  let env: TestEnvironment;

  beforeEach(async () => {
    env = await setupTestEnvironment();
  });

  afterEach(async () => {
    await teardownTestEnvironment(env);
  });

  async function startAgent() {
    const handler = new CallbackHandler();
    const manager = CallbackManager.configure([handler])!;
    return manager.handleChainStart(
      { lc: 1, type: "not_implemented", id: ["tests", "test-agent"] },
      { input: "Count the orders." },
    );
  }

  it("keeps the chain, action, and tool spans in the same trace", async () => {
    const chainRun = await startAgent();
    await chainRun.handleAgentAction({
      tool: "lookup-order-status",
      toolInput: "active",
      log: "Look up open status",
    });
    await chainRun.handleAgentAction({
      tool: "count-orders",
      toolInput: "open",
      log: "Count open orders",
    });

    const tool = new DynamicTool({
      name: "count-orders-tool",
      description: "Returns a local order count",
      func: async () => "3",
    });
    expect(await tool.invoke("open", { callbacks: chainRun.getChild() })).toBe(
      "3",
    );

    await chainRun.handleAgentEnd({
      returnValues: { output: "3 orders" },
      log: "Finished",
    });
    await chainRun.handleChainEnd({ output: "3 orders" });
    await env.spanProcessor.forceFlush();

    const chain = env.mockExporter.getSpanByName("test-agent");
    const action = env.mockExporter.getSpanByName("count-orders");
    const toolSpan = env.mockExporter.getSpanByName("count-orders-tool");
    expect(chain).toBeDefined();
    expect(action).toBeDefined();
    expect(toolSpan).toBeDefined();
    expect(env.mockExporter.getSpanCount()).toBe(4);
    const previousAction = env.mockExporter.getSpanByName(
      "lookup-order-status",
    );
    expect(previousAction?.parentSpanContext?.spanId).toBe(
      chain!.spanContext().spanId,
    );
    expect(action!.parentSpanContext?.spanId).toBe(chain!.spanContext().spanId);
    expect(toolSpan!.parentSpanContext?.spanId).toBe(
      chain!.spanContext().spanId,
    );
    expect(action!.spanContext().traceId).toBe(chain!.spanContext().traceId);
    expect(toolSpan!.spanContext().traceId).toBe(chain!.spanContext().traceId);
    expect(
      chain!.attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
    ).toBe("3 orders");
    expect(
      action!.attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
    ).toContain("Finished");
  });

  it("still accepts standalone agent callbacks", async () => {
    const handler = new CallbackHandler();
    await handler.handleAgentAction(
      { tool: "standalone", toolInput: "open", log: "Count orders" },
      "standalone-run",
    );
    await handler.handleAgentEnd(
      { returnValues: { output: "3 orders" }, log: "Finished standalone" },
      "standalone-run",
    );
    await env.spanProcessor.forceFlush();

    await waitForSpanExport(env.mockExporter, 1);
    const standalone = env.mockExporter.getSpanByName("standalone");
    expect(env.mockExporter.getSpanCount()).toBe(1);
    expect(standalone?.parentSpanContext).toBeUndefined();
    expect(
      standalone?.attributes[LangfuseOtelSpanAttributes.OBSERVATION_OUTPUT],
    ).toContain("Finished standalone");
  });

  it("ends pending agent actions when the chain fails", async () => {
    const chainRun = await startAgent();
    await chainRun.handleAgentAction({
      tool: "failing-action",
      toolInput: "open",
      log: "Count open orders",
    });
    await chainRun.handleChainError(new Error("task failed"));
    await env.spanProcessor.forceFlush();

    const chain = env.mockExporter.getSpanByName("test-agent");
    const action = env.mockExporter.getSpanByName("failing-action");
    expect(chain).toBeDefined();
    expect(action).toBeDefined();
    expect(action!.parentSpanContext?.spanId).toBe(chain!.spanContext().spanId);
    expect(
      chain!.attributes[LangfuseOtelSpanAttributes.OBSERVATION_LEVEL],
    ).toBe("ERROR");
  });
});
