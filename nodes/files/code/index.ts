import { appendFile, mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  Item,
  JsonValue,
  Node,
  NodeErrorLike,
} from "../../../notch-node.d.ts";

function createFileError(message: string, code: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = code;
  err.retryable = false;
  return err;
}

const filesNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, idx): Promise<Item> => {
      if (ctx.signal.aborted) {
        throw createFileError("File operation aborted", "ABORT_ERR");
      }

      const operation = (await ctx.param<string>("operation", idx)) ?? "read";
      const filePath = (await ctx.param<string>("filePath", idx))?.trim();
      if (!filePath) {
        throw createFileError("filePath is required", "INVALID_INPUT");
      }

      const format = (await ctx.param<string>("format", idx)) ?? "auto";
      const append = (await ctx.param<boolean>("append", idx)) ?? false;

      if (operation === "read") {
        const file = Bun.file(filePath);
        if (!(await file.exists())) {
          throw createFileError(
            `files: file does not exist: "${filePath}"`,
            "ENOENT",
          );
        }
        if (format === "binary") {
          const bytes = await file.bytes();
          const binRef = await ctx.binary.create(
            bytes,
            file.type || "application/octet-stream",
            filePath.split(/[\\/]/).pop(),
          );
          return {
            json: { filePath },
            binary: { data: binRef },
            from: [{ input: "main", index: idx }],
          };
        }
        const text = await file.text();
        let data: JsonValue = text;
        if (
          format === "json" ||
          (format === "auto" && filePath.endsWith(".json"))
        ) {
          try {
            data = text ? (JSON.parse(text) as JsonValue) : null;
          } catch (err) {
            const detail = err instanceof Error ? err.message : String(err);
            throw createFileError(
              `files: invalid JSON in "${filePath}": ${detail}`,
              "INVALID_JSON",
            );
          }
        }
        return {
          json: { filePath, data },
          from: [{ input: "main", index: idx }],
        };
      }

      // write operation
      await mkdir(dirname(filePath), { recursive: true });
      const binEntry = item.binary ? Object.values(item.binary)[0] : undefined;
      let bytesToWrite: Uint8Array;
      if (binEntry) {
        bytesToWrite = await ctx.binary.read(binEntry);
      } else {
        const data = await ctx.param<JsonValue>("data", idx);
        const text =
          typeof data === "string"
            ? data
            : JSON.stringify(data ?? null, null, 2);
        bytesToWrite = new TextEncoder().encode(text);
      }

      if (append) {
        await appendFile(filePath, bytesToWrite);
      } else {
        const tmp = join(
          dirname(filePath),
          `.tmp-notch-${process.pid}-${crypto.randomUUID()}`,
        );
        try {
          await Bun.write(tmp, bytesToWrite);
          await rename(tmp, filePath);
        } catch (err) {
          await rm(tmp, { force: true }).catch(() => {});
          throw err;
        }
      }

      return {
        json: { filePath, bytes: bytesToWrite.byteLength, ok: true },
        from: [{ input: "main", index: idx }],
      };
    });
  },
};

export default filesNode;
