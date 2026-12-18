import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  BinaryRef,
  Item,
  NodeErrorLike,
  RunContext,
} from "../../../notch-node.d.ts";
import filesNode from "../code/index";

function createMockRunContext(
  items: Item[],
  params: Record<string, unknown>,
  binaryStore: Record<string, Uint8Array> = {},
  signal?: AbortSignal,
): RunContext {
  return {
    signal: signal ?? new AbortController().signal,
    runId: "run-files-test",
    nodeName: "Files",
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
      create: async (bytes, mimeType, fileName) => {
        const id = crypto.randomUUID();
        binaryStore[id] = bytes;
        return {
          id,
          size: bytes.byteLength,
          mimeType,
          fileName,
        };
      },
      read: async (ref: BinaryRef) => {
        const data = binaryStore[ref.id];
        if (!data) throw new Error(`Missing binary ${ref.id}`);
        return data;
      },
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
    idempotencyKey: (idx) => `run-files-test:Files:${idx}`,
    onClose: () => {},
    log: () => {},
    state: { get: async () => undefined, set: async () => {} },
    http: { fetch },
  };
}

describe("files node", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it("writes atomically without leaving temp files and reads JSON/binary back", async () => {
    const dir = await mkdtemp(join(tmpdir(), "notch-files-test-"));
    tempDirs.push(dir);
    const jsonPath = join(dir, "nested", "data.json");

    const writeOut = (await filesNode.run!(
      createMockRunContext([{ json: {} }], {
        operation: "write",
        filePath: jsonPath,
        data: { hello: "world" },
      }),
    )) as Item[];
    expect(writeOut[0].json.ok).toBe(true);

    const entries = await readdir(join(dir, "nested"));
    expect(entries).toEqual(["data.json"]);

    const readOut = (await filesNode.run!(
      createMockRunContext([{ json: {} }], {
        operation: "read",
        filePath: jsonPath,
        format: "auto",
      }),
    )) as Item[];
    expect(readOut[0].json.data).toEqual({ hello: "world" });
  });

  it("throws NodeError on missing file, invalid JSON, and aborted signal", async () => {
    const dir = await mkdtemp(join(tmpdir(), "notch-files-test-"));
    tempDirs.push(dir);

    let missingErr: NodeErrorLike | undefined;
    try {
      await filesNode.run!(
        createMockRunContext([{ json: {} }], {
          operation: "read",
          filePath: join(dir, "missing.txt"),
        }),
      );
    } catch (err) {
      missingErr = err as NodeErrorLike;
    }
    expect(missingErr?.name).toBe("NodeError");
    expect(missingErr?.code).toBe("ENOENT");
    expect(missingErr?.retryable).toBe(false);

    const badJsonPath = join(dir, "bad.json");
    await Bun.write(badJsonPath, "{not-valid-json");

    let jsonErr: NodeErrorLike | undefined;
    try {
      await filesNode.run!(
        createMockRunContext([{ json: {} }], {
          operation: "read",
          filePath: badJsonPath,
          format: "json",
        }),
      );
    } catch (err) {
      jsonErr = err as NodeErrorLike;
    }
    expect(jsonErr?.name).toBe("NodeError");
    expect(jsonErr?.code).toBe("INVALID_JSON");
    expect(jsonErr?.retryable).toBe(false);

    const controller = new AbortController();
    controller.abort();
    let abortErr: NodeErrorLike | undefined;
    try {
      await filesNode.run!(
        createMockRunContext(
          [{ json: {} }],
          { operation: "read", filePath: badJsonPath },
          {},
          controller.signal,
        ),
      );
    } catch (err) {
      abortErr = err as NodeErrorLike;
    }
    expect(abortErr?.name).toBe("NodeError");
    expect(abortErr?.code).toBe("ABORT_ERR");
  });
});
