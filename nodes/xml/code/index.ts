import { XMLBuilder, XMLParser, XMLValidator } from "fast-xml-parser";
import type {
  Item,
  JsonObject,
  JsonValue,
  Node,
  NodeErrorLike,
} from "../../../notch-node.d.ts";

function createInputError(message: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = "INVALID_INPUT";
  err.retryable = false;
  return err;
}

const xmlNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, index): Promise<Item> => {
      const mode = (await ctx.param<string>("mode", index)) ?? "xmlToJson";
      const rawData = await ctx.param<JsonValue>("data", index);
      const destinationKey =
        (await ctx.param<string>("destinationKey", index))?.trim() || "data";
      const rootName =
        (await ctx.param<string>("rootName", index))?.trim() || "root";
      const ignoreAttributes =
        (await ctx.param<boolean>("ignoreAttributes", index)) ?? false;
      const attributeNamePrefix =
        (await ctx.param<string>("attributeNamePrefix", index)) ?? "@_";
      const headless = (await ctx.param<boolean>("headless", index)) ?? false;
      const pretty = (await ctx.param<boolean>("pretty", index)) ?? true;

      if (mode === "xmlToJson") {
        if (typeof rawData !== "string" || !rawData.trim()) {
          throw createInputError("XML input data must be a non-empty string");
        }
        const validation = XMLValidator.validate(rawData);
        if (validation !== true) {
          throw createInputError(
            `Invalid XML at line ${validation.err.line}: ${validation.err.msg}`,
          );
        }

        const parser = new XMLParser({
          ignoreAttributes,
          attributeNamePrefix,
        });
        const parsed = parser.parse(rawData) as JsonValue;

        return {
          json: {
            ...item.json,
            [destinationKey]: parsed,
          },
          ...(item.binary ? { binary: item.binary } : {}),
          from: [{ input: "main", index }],
        };
      }

      if (mode === "jsonToXml") {
        if (rawData === undefined || rawData === null) {
          throw createInputError("JSON input data is required for jsonToXml");
        }

        const builder = new XMLBuilder({
          ignoreAttributes,
          attributeNamePrefix,
          format: pretty,
        });

        const isSingleRootObject =
          typeof rawData === "object" &&
          !Array.isArray(rawData) &&
          Object.keys(rawData as JsonObject).length === 1;
        const payload = isSingleRootObject ? rawData : { [rootName]: rawData };
        const xmlBody = builder.build(payload).trimEnd();
        const xmlString = headless
          ? xmlBody
          : `<?xml version="1.0" encoding="UTF-8"?>\n${xmlBody}`;

        return {
          json: {
            ...item.json,
            [destinationKey]: xmlString,
          },
          ...(item.binary ? { binary: item.binary } : {}),
          from: [{ input: "main", index }],
        };
      }

      throw createInputError(`Unsupported XML mode: ${mode}`);
    });
  },
};

export default xmlNode;
