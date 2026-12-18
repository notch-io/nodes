import { marked } from "marked";
import { NodeHtmlMarkdown } from "node-html-markdown";
import type { Item, Node, NodeErrorLike } from "../../../notch-node.d.ts";

function createInputError(message: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = "INVALID_INPUT";
  err.retryable = false;
  return err;
}

const markdownNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, index): Promise<Item> => {
      const mode = (await ctx.param<string>("mode", index)) ?? "markdownToHtml";
      const data = await ctx.param<string>("data", index);
      const destinationKey =
        (await ctx.param<string>("destinationKey", index))?.trim() || "data";
      const ignoreLinks =
        (await ctx.param<boolean>("ignoreLinks", index)) ?? false;
      const ignoreImages =
        (await ctx.param<boolean>("ignoreImages", index)) ?? false;

      if (typeof data !== "string") {
        throw createInputError("Input data must be a string");
      }

      let converted: string;
      if (mode === "markdownToHtml") {
        converted = marked.parse(data, { async: false });
      } else if (mode === "htmlToMarkdown") {
        const translator = new NodeHtmlMarkdown({
          ...(ignoreLinks ? { ignore: ["a"] } : {}),
          ...(ignoreImages
            ? { ignore: ignoreLinks ? ["a", "img"] : ["img"] }
            : {}),
        });
        converted = translator.translate(data);
      } else {
        throw createInputError(`Unsupported markdown mode: ${mode}`);
      }

      return {
        json: {
          ...item.json,
          [destinationKey]: converted,
        },
        ...(item.binary ? { binary: item.binary } : {}),
        from: [{ input: "main", index }],
      };
    });
  },
};

export default markdownNode;
