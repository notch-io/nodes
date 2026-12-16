import type { JsonValue, Node } from "../../../notch-node.d.ts";

const switchNode: Node = {
  async run(ctx) {
    const cases = await ctx.param<string[]>("cases");
    return ctx.each(async (item, idx) => {
      const value = await ctx.param<JsonValue>("value", idx);
      const strVal = String(value);
      const matched = cases.find((c) => c === strVal);
      return matched ? { [matched]: item } : { fallback: item };
    });
  },
};

export default switchNode;
