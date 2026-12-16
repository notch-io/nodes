import type { JsonObject, Node } from "../../../notch-node.d.ts";

const manualNode: Node = {
  async start(ctx) {
    const payload = await ctx.param<JsonObject | undefined>("payload");
    const json: JsonObject =
      typeof payload === "object" && payload !== null && !Array.isArray(payload)
        ? payload
        : {};
    return {
      async triggerNow() {
        await ctx.emit([{ json }]);
      },
      async stop() {},
    };
  },
};

export default manualNode;
