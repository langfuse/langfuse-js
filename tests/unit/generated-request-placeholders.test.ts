import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { LangfuseAPIClient } from "@langfuse/core";

const script = resolve(
  process.cwd(),
  "scripts/patch-generated-request-placeholders.mjs",
);

function runScript(...args: string[]): string {
  return execFileSync(process.execPath, [script, ...args], {
    encoding: "utf8",
  });
}

type PlaceholderMethod = {
  accessor: string;
  method: string;
  pathParams: string[];
  label: string;
};

// Read from the generated client so API regenerations need no test update.
const placeholderMethods = JSON.parse(
  runScript("--list"),
) as PlaceholderMethod[];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generated request placeholders", () => {
  it("covers every generated method without a request object", () => {
    expect(() => runScript("--check")).not.toThrow();
  });

  it("patches Fern output once and leaves request-bearing methods alone", () => {
    const apiRoot = mkdtempSync(join(tmpdir(), "langfuse-placeholders-"));
    const clientDir = join(apiRoot, "api", "resources", "things", "client");
    mkdirSync(clientDir, { recursive: true });
    const clientFile = join(clientDir, "Client.ts");
    writeFileSync(
      clientFile,
      [
        "export class Things {",
        "    /**",
        "     * @param {Things.RequestOptions} requestOptions - Request-specific configuration.",
        "     */",
        "    public ping(requestOptions?: Things.RequestOptions): Promise<void> {",
        "        return this.__ping(requestOptions);",
        "    }",
        "",
        "    /**",
        "     * @param {string} thingId",
        "     * @param {Things.RequestOptions} requestOptions - Request-specific configuration.",
        "     */",
        "    public get(",
        "        thingId: string,",
        "        requestOptions?: Things.RequestOptions,",
        "    ): Promise<void> {",
        "        return this.__get(thingId, requestOptions);",
        "    }",
        "",
        "    public list(",
        "        request: ListThingsRequest = {},",
        "        requestOptions?: Things.RequestOptions,",
        "    ): Promise<void> {",
        "        return this.__list(request, requestOptions);",
        "    }",
        "}",
        "",
      ].join("\n"),
    );

    try {
      runScript("--api-root", apiRoot);
      const patched = readFileSync(clientFile, "utf8");
      expect(patched).toContain(
        "public ping(request: Record<string, never> = {}, requestOptions?: Things.RequestOptions)",
      );
      expect(patched).toContain(
        [
          "        thingId: string,",
          "        request: Record<string, never> = {},",
          "        requestOptions?: Things.RequestOptions,",
        ].join("\n"),
      );
      expect(patched).toContain(
        "     * @param {Record<string, never>} request - ",
      );
      expect(
        patched.match(/request: Record<string, never> = \{\}/g),
      ).toHaveLength(2);
      expect(patched).toContain("request: ListThingsRequest = {},");

      runScript("--api-root", apiRoot);
      expect(readFileSync(clientFile, "utf8")).toBe(patched);
      expect(() => runScript("--api-root", apiRoot, "--check")).not.toThrow();
      expect(
        (
          JSON.parse(runScript("--api-root", apiRoot, "--list")) as {
            label: string;
          }[]
        ).map((method) => method.label),
      ).toEqual(["things.ping()", "things.get(thingId)"]);

      writeFileSync(
        clientFile,
        "export class Things {\n    public get(thingId?: string, requestOptions?: Things.RequestOptions) {}\n}\n",
      );
      expect(() => runScript("--api-root", apiRoot)).toThrow(
        /Unexpected parameter shape/,
      );
    } finally {
      rmSync(apiRoot, { recursive: true, force: true });
    }
  });

  it.each(placeholderMethods)(
    "honors requestOptions after the placeholder in $label",
    async ({ accessor, method, pathParams }) => {
      const fetchMock = vi.fn(async () => {
        return new Response("{}", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      });
      vi.stubGlobal("fetch", fetchMock);
      const client = new LangfuseAPIClient({
        environment: "https://cloud.langfuse.com",
        username: "public-key",
        password: "secret-key",
      });

      const resource = accessor
        .split(".")
        .reduce<any>((current, key) => current[key], client);
      await resource[method](
        ...pathParams.map((param) => `${param}-value`),
        {},
        {
          headers: { "X-Placeholder-Check": "kept" },
          queryParams: { probe: "kept" },
        },
      );

      expect(fetchMock).toHaveBeenCalledOnce();
      const [url, init] = fetchMock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(new Headers(init.headers).get("X-Placeholder-Check")).toBe("kept");
      expect(new URL(url).searchParams.get("probe")).toBe("kept");
      for (const param of pathParams) {
        expect(url).toContain(`${param}-value`);
      }
    },
  );
});
