import { describe, expect, it } from "bun:test";
import type { Item, NodeErrorLike, RunContext } from "../../../notch-node.d.ts";
import xmlNode from "../code/index";

function createMockRunContext(
  items: Item[],
  params: Record<string, unknown>,
): RunContext {
  return {
    signal: new AbortController().signal,
    runId: "run-xml-test",
    nodeName: "XML",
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
    idempotencyKey: (idx) => `run-xml-test:XML:${idx}`,
    onClose: () => {},
    log: () => {},
    state: { get: async () => undefined, set: async () => {} },
    http: { fetch },
  };
}

describe("xml node", () => {
  it("converts XML with attributes to JSON and back to XML", async () => {
    const xmlInput =
      '<note id="42"><to>Alice</to><body lang="en">Hello</body></note>';
    const toJsonCtx = createMockRunContext([{ json: {} }], {
      mode: "xmlToJson",
      data: xmlInput,
      destinationKey: "parsed",
    });

    const jsonOut = (await xmlNode.run!(toJsonCtx)) as Item[];
    expect(jsonOut[0].json.parsed).toEqual({
      note: {
        "@_id": "42",
        to: "Alice",
        body: {
          "#text": "Hello",
          "@_lang": "en",
        },
      },
    });

    const toXmlCtx = createMockRunContext([{ json: {} }], {
      mode: "jsonToXml",
      data: jsonOut[0].json.parsed,
      destinationKey: "xml",
      headless: false,
      pretty: true,
    });

    const xmlOut = (await xmlNode.run!(toXmlCtx)) as Item[];
    expect(String(xmlOut[0].json.xml)).toContain(
      '<?xml version="1.0" encoding="UTF-8"?>',
    );
    expect(String(xmlOut[0].json.xml)).toContain('<note id="42">');
    expect(String(xmlOut[0].json.xml)).toContain("<to>Alice</to>");
  });

  it("throws INVALID_INPUT NodeError on malformed XML", async () => {
    const badCtx = createMockRunContext([{ json: {} }], {
      mode: "xmlToJson",
      data: "<note><unclosed></note>",
    });

    let caught: NodeErrorLike | undefined;
    try {
      await xmlNode.run!(badCtx);
    } catch (err) {
      caught = err as NodeErrorLike;
    }
    expect(caught?.name).toBe("NodeError");
    expect(caught?.code).toBe("INVALID_INPUT");
    expect(caught?.retryable).toBe(false);
  });
});
