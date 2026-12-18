import type { Item, JsonObject, Node } from "../../../notch-node.d.ts";

const mergeNode: Node = {
  async run(ctx) {
    const inputNames = (await ctx.param<string[]>("inputNames")) ?? [
      "in0",
      "in1",
    ];
    const mode = (await ctx.param<string>("mode")) ?? "append";

    if (mode === "append") {
      const out: Item[] = [];
      for (const port of inputNames) {
        out.push(...ctx.input(port));
      }
      return out;
    }

    const lists = inputNames.map((p) => ctx.input(p));
    const maxLen = Math.max(0, ...lists.map((l) => l.length));
    const out: Item[] = [];
    for (let i = 0; i < maxLen; i++) {
      let merged: JsonObject = {};
      for (const list of lists) {
        const item = list[i];
        if (item) {
          merged = { ...merged, ...item.json };
        }
      }
      out.push({ json: merged });
    }
    return out;
  },
};

export default mergeNode;
