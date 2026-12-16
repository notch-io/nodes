import type { Node } from "../../../notch-node.d.ts";

const limitNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    const maxItems = Math.max(
      0,
      Math.floor((await ctx.param<number>("maxItems")) ?? 1),
    );
    const keep = (await ctx.param<string>("keep")) ?? "firstItems";
    if (maxItems === 0 || items.length === 0) return [];
    return keep === "lastItems"
      ? items.slice(-maxItems)
      : items.slice(0, maxItems);
  },
};

export default limitNode;
