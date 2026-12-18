import { describe, expect, it } from "bun:test";
import type { Item, RunContext } from "../../../notch-node.d.ts";
import markdownNode from "../code/index";

function createMockRunContext(
  items: Item[],
  params: Record<string, unknown>,
): RunContext {
  return {
    signal: new AbortController().signal,
    runId: "run-md-test",
    nodeName: "Markdown",
    input: () => items,
    param: async <T>(name: string): Promise<T> => params[name] as T,
    each: async (fn) => {
      const results: Item[] = [];
      for (let i = 0; i < items.length; i++) {
        const res = await fn(items[i], i);
        if (Array.isArray(res)) {
          results.push(...res);
        } else if ("json" in res) {
          results.push(res as Item);
        }
      }
      return results;
    },
    binary: {
      create: async (bytes, mimeType, fileName) => ({
        id: crypto.randomUUID(),
        size: bytes.byteLength,
        mimeType,
        fileName,
      }),
      read: async () => new Uint8Array(),
    },
    process: {
      run: async () => ({
        exitCode: 0,
        stdout: new Uint8Array(),
        stderr: new Uint8Array(),
      }),
    },
    runJavaScript: async () => null,
    workflows: { run: async () => [] },
    respond: () => {},
    idempotencyKey: (idx) => `run-md-test:Markdown:${idx}`,
    onClose: () => {},
    log: () => {},
    state: { get: async () => undefined, set: async () => {} },
    http: { fetch },
  };
}

describe("markdown node", () => {
  it("converts Markdown to HTML and HTML to Markdown", async () => {
    const mdCtx = createMockRunContext([{ json: { id: 1 } }], {
      mode: "markdownToHtml",
      data: "# Title\n\nHello **world**",
      destinationKey: "html",
    });

    const htmlOut = (await markdownNode.run!(mdCtx)) as Item[];
    expect(htmlOut[0].json.id).toBe(1);
    expect(String(htmlOut[0].json.html)).toContain("<h1>Title</h1>");
    expect(String(htmlOut[0].json.html)).toContain("<strong>world</strong>");

    const htmlCtx = createMockRunContext([{ json: {} }], {
      mode: "htmlToMarkdown",
      data: '<h1>Title</h1><p>Visit <a href="https://example.com">site</a></p>',
      destinationKey: "md",
      ignoreLinks: true,
    });

    const mdOut = (await markdownNode.run!(htmlCtx)) as Item[];
    expect(String(mdOut[0].json.md)).toContain("# Title");
    expect(String(mdOut[0].json.md)).not.toContain("https://example.com");
  });
});
