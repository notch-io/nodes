import type { Node } from "../../../notch-node.d.ts";

const filterNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, idx) => {
      const keep = await ctx.param<boolean>("condition", idx);
      return keep ? { kept: item } : { discarded: item };
    });
  },
};

export default filterNode;
