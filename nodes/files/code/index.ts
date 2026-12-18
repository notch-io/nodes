import { appendFile, mkdir, rename } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { JsonValue, Node } from "../../../notch-node.d.ts";

const filesNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, idx) => {
      const operation = (await ctx.param<string>("operation", idx)) ?? "read";
      const filePath = await ctx.param<string>("filePath", idx);
      const format = (await ctx.param<string>("format", idx)) ?? "auto";
      const append = (await ctx.param<boolean>("append", idx)) ?? false;

      if (operation === "read") {
        const file = Bun.file(filePath);
        if (!(await file.exists())) {
          throw new Error(`files: file does not exist: "${filePath}"`);
        }
        if (format === "binary") {
          const bytes = await file.bytes();
          const binRef = await ctx.binary.create(
            bytes,
            file.type || "application/octet-stream",
            filePath.split(/[\\/]/).pop(),
          );
          return { json: { filePath }, binary: { data: binRef } };
        }
        const text = await file.text();
        let data: JsonValue = text;
        if (
          format === "json" ||
          (format === "auto" && filePath.endsWith(".json"))
        ) {
          data = text ? (JSON.parse(text) as JsonValue) : null;
        }
        return { json: { filePath, data } };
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
          `.tmp-notch-${process.pid}-${Date.now()}`,
        );
        await Bun.write(tmp, bytesToWrite);
        await rename(tmp, filePath);
      }

      return { json: { filePath, bytes: bytesToWrite.byteLength, ok: true } };
    });
  },
};

export default filesNode;
