import { describe, expect, it } from "bun:test";
import codeNode from "../code/index.ts";

describe("code node (T-501)", () => {
  it("delegates execution to ctx.runJavaScript and normalizes items", async () => {
    let capturedSource = "";
    const ctx = {
      signal: new AbortController().signal,
      runId: "run-1",
      nodeName: "Code",
      input: () => [{ json: { x: 21 } }],
      param: async <T>(name: string): Promise<T> =>
        (name === "jsCode"
          ? "return [{ doubled: items[0].json.x * 2 }];"
          : undefined) as T,
      each: async () => [],
      binary: {
        create: async () => ({ id: "1", size: 0, mimeType: "text/plain" }),
        read: async () => new Uint8Array(0),
      },
      process: {
        run: async () => ({
          exitCode: 0,
          stdout: new Uint8Array(0),
          stderr: new Uint8Array(0),
        }),
      },
      runJavaScript: async (source: string) => {
        capturedSource = source;
        return [{ doubled: 42 }];
      },
      workflows: { run: async () => [] },
      respond: () => {},
      idempotencyKey: (i: number) => `run-1:Code:${i}`,
      onClose: () => {},
      log: () => {},
      state: { get: async () => undefined, set: async () => {} },
      http: { fetch },
    };

    const out = await codeNode.run!(ctx);
    expect(capturedSource).toContain("const items = input;");
    expect(out).toEqual([
      {
        json: { doubled: 42 },
        from: [{ input: "main", index: 0 }],
      },
    ]);
  });
});
