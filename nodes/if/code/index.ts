import type { Node } from "../../../notch-node.d.ts";

const ifNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, idx) => {
      const cond = await ctx.param<boolean>("condition", idx);
      return cond ? { true: item } : { false: item };
    });
  },
};

export default ifNode;
