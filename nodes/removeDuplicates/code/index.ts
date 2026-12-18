import type { Item, Node } from "../../../notch-node.d.ts";

function getKey(item: Item, compareField?: string): string {
  if (!compareField) {
    return JSON.stringify(item.json);
  }
  let curr: unknown = item.json;
  for (const seg of compareField.split(".")) {
    if (typeof curr !== "object" || curr === null) {
      curr = undefined;
      break;
    }
    curr = (curr as Record<string, unknown>)[seg];
  }
  return JSON.stringify(curr ?? null);
}

const removeDuplicatesNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    const operation = (await ctx.param<string>("operation")) ?? "currentInput";
    const compareField = await ctx.param<string | undefined>("compareField");
    const historySize = Math.max(
      1,
      Math.floor((await ctx.param<number>("historySize")) ?? 10000),
    );

    if (operation === "clearHistory") {
      await ctx.state.set("seen", []);
      return { kept: [...items], discarded: [] };
    }

    const stored =
      operation === "previousExecutions"
        ? (((await ctx.state.get("seen")) as string[] | undefined) ?? [])
        : [];

    const seenOrder = [...stored];
    const seenSet = new Set<string>(seenOrder);
    const kept: Item[] = [];
    const discarded: Item[] = [];

    for (const item of items) {
      const key = getKey(item, compareField);
      if (seenSet.has(key)) {
        discarded.push(item);
      } else {
        seenSet.add(key);
        seenOrder.push(key);
        kept.push(item);
      }
    }

    if (operation === "previousExecutions") {
      const trimmed = seenOrder.slice(-historySize);
      await ctx.state.set("seen", trimmed);
    }

    return { kept, discarded };
  },
};

export default removeDuplicatesNode;
