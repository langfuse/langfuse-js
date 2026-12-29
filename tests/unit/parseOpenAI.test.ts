import { describe, expect, it } from "vitest";

import { getToolCallOutput } from "../../packages/openai/src/parseOpenAI.js";

describe("getToolCallOutput", () => {
  it("preserves id and type from streamed tool call deltas", () => {
    const output = getToolCallOutput([
      {
        index: 0,
        id: "call_11_d3byai000i7erigkyts7x14q",
        type: "function",
        function: { name: "cls_check_query", arguments: '{"query":' },
      },
      {
        index: 0,
        function: { arguments: '"* | SELECT count(*)"}' },
      },
    ]);

    expect(output).toEqual({
      tool_calls: [
        {
          id: "call_11_d3byai000i7erigkyts7x14q",
          type: "function",
          function: {
            name: "cls_check_query",
            arguments: '{"query":"* | SELECT count(*)"}',
          },
        },
      ],
    });
  });

  it("omits id and type when not present in deltas", () => {
    const output = getToolCallOutput([
      {
        index: 0,
        function: { name: "ping", arguments: "{}" },
      },
    ]);

    expect(output).toEqual({
      tool_calls: [
        {
          function: {
            name: "ping",
            arguments: "{}",
          },
        },
      ],
    });
  });
});
