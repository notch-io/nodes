import type { Node } from "../../../notch-node.d.ts";

const aggregateNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    if (items.length === 0) return [];
    const dest = (await ctx.param<string>("destinationFieldName")) ?? "data";
    return [{ json: { [dest]: items.map((i) => i.json) } }];
  },
};

export default aggregateNode;
