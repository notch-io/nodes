import type { Item, Node } from "../../../notch-node.d.ts";

const executeWorkflowNode: Node = {
  async run(ctx) {
    const items = [...ctx.input()];
    const mode = (await ctx.param<string>("mode")) ?? "once";
    if (mode === "once") {
      const workflowPath = await ctx.param<string>("workflowPath", 0);
      return ctx.workflows.run(workflowPath, items);
    }

    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      const workflowPath = await ctx.param<string>("workflowPath", i);
      const res = await ctx.workflows.run(workflowPath, [items[i]!]);
      out.push(...res);
    }
    return out;
  },
};

export default executeWorkflowNode;
