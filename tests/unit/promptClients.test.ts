import { ChatMessageType, ChatPromptClient } from "@langfuse/client";
import type { ChatMessage, ChatMessageWithPlaceholders } from "@langfuse/core";
import { describe, expect, it } from "vitest";

function createChatPrompt(
  prompt: (ChatMessage | ChatMessageWithPlaceholders)[],
): ChatPromptClient {
  return new ChatPromptClient({
    name: "test-chat-prompt",
    version: 1,
    prompt,
    type: "chat",
    config: {},
    labels: [],
    tags: [],
  });
}

describe("ChatPromptClient.compile() with placeholders", () => {
  it("preserves unknown {{...}} expressions in placeholder messages instead of deleting them", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "history" },
      { role: "user", content: "Answer as {{persona}}" },
    ]);

    const history = [
      { role: "user", content: "In Vue I wrote <p>{{ message }}</p>, why?" },
      {
        role: "assistant",
        content: "Check {{ user.name }} or {{ .Name }} in the template.",
      },
    ];

    expect(client.compile({ persona: "a tutor" }, { history })).toEqual([
      { role: "user", content: "In Vue I wrote <p>{{ message }}</p>, why?" },
      {
        role: "assistant",
        content: "Check {{ user.name }} or {{ .Name }} in the template.",
      },
      { role: "user", content: "Answer as a tutor" },
    ]);

    expect(client.compile(undefined, { history })).toEqual([
      { role: "user", content: "In Vue I wrote <p>{{ message }}</p>, why?" },
      {
        role: "assistant",
        content: "Check {{ user.name }} or {{ .Name }} in the template.",
      },
      { role: "user", content: "Answer as " },
    ]);
  });

  it("preserves mustache comments, partials, sections, and unescaped tags verbatim in placeholder messages", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "history" },
    ]);

    const rawContent =
      "{{! note}} {{> header}} {{#cond}}a{{/cond}} {{^cond}}b{{/cond}} {{{raw}}} {{&amp}}";

    expect(
      client.compile(
        { cond: "true", raw: "VAL", amp: "AMP" },
        { history: [{ role: "user", content: rawContent }] },
      ),
    ).toEqual([{ role: "user", content: rawContent }]);
  });

  it("does not throw on unbalanced or malformed mustache syntax in placeholder messages", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "history" },
      { role: "user", content: "Answer as {{persona}}" },
    ]);

    const compiled = client.compile(
      { persona: "a tutor" },
      {
        history: [
          {
            role: "assistant",
            content: "Close the block with {{/each}} in Handlebars.",
          },
          { role: "user", content: "{{#each items}}" },
          { role: "user", content: "In Jinja, type {{ to start an expression" },
          {
            role: "user",
            content: "In Jinja, type {{ before talking to {{persona}}",
          },
        ],
      },
    );

    expect(compiled).toEqual([
      {
        role: "assistant",
        content: "Close the block with {{/each}} in Handlebars.",
      },
      { role: "user", content: "{{#each items}}" },
      { role: "user", content: "In Jinja, type {{ to start an expression" },
      {
        role: "user",
        content: "In Jinja, type {{ before talking to a tutor",
      },
      { role: "user", content: "Answer as a tutor" },
    ]);
  });

  it("does not resolve Object.prototype properties inside placeholder messages", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "history" },
    ]);

    const content = "{{toString}} {{constructor}} {{hasOwnProperty}}";
    expect(
      client.compile({}, { history: [{ role: "user", content }] }),
    ).toEqual([{ role: "user", content }]);
  });

  it("substitutes known variables in placeholder messages without mutating inputs or double-interpolating", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "examples" },
      { role: "user", content: "Help with {{task}}" },
    ]);

    const originalMsg = {
      role: "user",
      content: "Show {{task}} and {{ task }} and {{first}}",
      name: "alice",
    };

    const compiled = client.compile(
      {
        task: "coding",
        first: "{{task}}",
        zero: 0 as unknown as string,
        empty: null as unknown as string,
      },
      {
        examples: [
          originalMsg,
          { role: "assistant", content: "Count: {{zero}}, empty: [{{empty}}]" },
        ],
      },
    );

    expect(compiled).toEqual([
      {
        role: "user",
        content: "Show coding and coding and {{task}}",
        name: "alice",
      },
      {
        role: "assistant",
        content: "Count: 0, empty: []",
      },
      { role: "user", content: "Help with coding" },
    ]);
    expect(originalMsg.content).toBe(
      "Show {{task}} and {{ task }} and {{first}}",
    );
  });

  it("keeps mustache rendering behavior for the prompt's own chat messages", () => {
    const client = createChatPrompt([
      {
        role: "system",
        content:
          "{{#strict}}Be strict. {{/strict}}Role: {{role}}, missing: {{missing}}",
      },
      { type: ChatMessageType.Placeholder, name: "history" },
    ]);

    expect(
      client.compile(
        { strict: "yes", role: "tutor" },
        { history: [{ role: "user", content: "Keep {{missing}} intact" }] },
      ),
    ).toEqual([
      { role: "system", content: "Be strict. Role: tutor, missing: " },
      { role: "user", content: "Keep {{missing}} intact" },
    ]);
  });

  it("handles non-string placeholder message content and non-array placeholder values safely", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "history" },
      { type: ChatMessageType.Placeholder, name: "empty" },
      { type: ChatMessageType.Placeholder, name: "scalar" },
      { type: ChatMessageType.Placeholder, name: "unresolved" },
    ]);

    const multimodalContent = [{ type: "text", text: "Hello {{name}}" }];
    const compiled = client.compile(
      { name: "Alice" },
      {
        history: [{ role: "user", content: multimodalContent }],
        empty: [],
        scalar: "raw",
      },
    );

    expect(compiled).toEqual([
      { role: "user", content: multimodalContent },
      '"raw"',
      { type: ChatMessageType.Placeholder, name: "unresolved" },
    ]);
  });

  it("preserves Mustache control and special tags even when variables contain control-prefixed keys", () => {
    const client = createChatPrompt([
      { type: ChatMessageType.Placeholder, name: "history" },
    ]);

    const compiled = client.compile(
      {
        user: "Alice",
        "#cond": "yes",
        "/cond": "end",
        "^inv": "no",
        "!note": "comment",
        ">part": "partial",
        "&raw": "unescaped",
        "{triple": "braced",
        "=<% %>=": "delim",
      },
      {
        history: [
          {
            role: "user",
            content:
              "Hi {{user}}: {{#cond}}text{{/cond}} {{^inv}}x{{/inv}} {{!note}} {{>part}} {{&raw}} {{{triple}}} {{=<% %>=}}",
          },
        ],
      },
    );

    expect(compiled).toEqual([
      {
        role: "user",
        content:
          "Hi Alice: {{#cond}}text{{/cond}} {{^inv}}x{{/inv}} {{!note}} {{>part}} {{&raw}} {{{triple}}} {{=<% %>=}}",
      },
    ]);
  });
});
