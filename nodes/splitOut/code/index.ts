import type { Item, JsonObject, Node } from "../../../notch-node.d.ts";

const splitOutNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      const field = await ctx.param<string>("fieldToSplitOut", i);
      const arr = item.json[field];
      if (!Array.isArray(arr)) continue;
      for (const entry of arr) {
        const json: JsonObject =
          typeof entry === "object" && entry !== null && !Array.isArray(entry)
            ? (entry as JsonObject)
            : { [field]: entry };
        out.push({ json, from: [{ input: "main", index: i }] });
      }
    }
    return out;
  },
};

export default splitOutNode;
