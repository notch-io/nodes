import type { Node, NodeErrorLike } from "../../../notch-node.d.ts";

const stopAndErrorNode: Node = {
  async run(ctx) {
    const msg = await ctx.param<string>("errorMessage");
    const code = await ctx.param<string | undefined>("errorCode");
    const err = new Error(msg) as NodeErrorLike;
    err.name = "NodeError";
    if (code) err.code = code;
    throw err;
  },
};

export default stopAndErrorNode;
