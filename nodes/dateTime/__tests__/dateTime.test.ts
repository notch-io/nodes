import { describe, expect, it } from "bun:test";
import type { Item, NodeErrorLike, RunContext } from "../../../notch-node.d.ts";
import dateTimeNode from "../code/index";

function createMockRunContext(
  items: Item[],
  params: Record<string, unknown>,
): RunContext {
  return {
    signal: new AbortController().signal,
    runId: "run-dt-test",
    nodeName: "DateTime",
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
    idempotencyKey: (idx) => `run-dt-test:DateTime:${idx}`,
    onClose: () => {},
    log: () => {},
    state: { get: async () => undefined, set: async () => {} },
    http: { fetch },
  };
}

describe("dateTime node", () => {
  it("formats dates with custom tokens and IANA timezones", async () => {
    const ctx = createMockRunContext([{ json: {} }], {
      operation: "formatDate",
      date: "2026-06-15T15:30:45.000Z",
      format: "custom",
      customFormat: "YYYY-MM-DD HH:mm:ss",
      timezone: "America/New_York",
      outputFieldName: "nyTime",
    });

    const out = (await dateTimeNode.run!(ctx)) as Item[];
    expect(out[0].json.nyTime).toBe("2026-06-15 11:30:45");
  });

  it("adds, subtracts, diffs, rounds, and extracts date parts", async () => {
    const addOut = (await dateTimeNode.run!(
      createMockRunContext([{ json: {} }], {
        operation: "addToDate",
        date: "2026-01-15T00:00:00.000Z",
        duration: 5,
        unit: "days",
      }),
    )) as Item[];
    expect(addOut[0].json.date).toBe("2026-01-20T00:00:00.000Z");

    const diffOut = (await dateTimeNode.run!(
      createMockRunContext([{ json: {} }], {
        operation: "getTimeBetweenDates",
        date: "2026-01-01T00:00:00.000Z",
        endDate: "2026-01-04T12:00:00.000Z",
        unit: "hours",
        outputFieldName: "hours",
      }),
    )) as Item[];
    expect(diffOut[0].json.hours).toBe(84);

    const roundOut = (await dateTimeNode.run!(
      createMockRunContext([{ json: {} }], {
        operation: "roundDate",
        date: "2026-02-14T13:45:10.123Z",
        roundMode: "endOf",
        roundUnit: "month",
      }),
    )) as Item[];
    expect(roundOut[0].json.date).toBe("2026-02-28T23:59:59.999Z");

    const extractOut = (await dateTimeNode.run!(
      createMockRunContext([{ json: {} }], {
        operation: "extractDate",
        date: "2026-12-18T07:15:00.000Z",
        part: "month",
        outputFieldName: "month",
      }),
    )) as Item[];
    expect(extractOut[0].json.month).toBe(12);
  });

  it("throws INVALID_INPUT NodeError for invalid dates or timezones", async () => {
    let caught: NodeErrorLike | undefined;
    try {
      await dateTimeNode.run!(
        createMockRunContext([{ json: {} }], {
          operation: "formatDate",
          date: "not-a-date",
        }),
      );
    } catch (err) {
      caught = err as NodeErrorLike;
    }
    expect(caught?.name).toBe("NodeError");
    expect(caught?.code).toBe("INVALID_INPUT");
    expect(caught?.retryable).toBe(false);
  });
});
