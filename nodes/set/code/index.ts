import type { JsonObject, Node } from "../../../notch-node.d.ts";

const setNode: Node = {
  async run(ctx) {
    const keepOnlySet =
      (await ctx.param<boolean | undefined>("keepOnlySet")) ?? false;
    return ctx.each(async (item, idx) => {
      const values = (await ctx.param<JsonObject>("values", idx)) ?? {};
      return {
        json: keepOnlySet ? { ...values } : { ...item.json, ...values },
        ...(item.binary ? { binary: item.binary } : {}),
      };
    });
  },
};

export default setNode;
