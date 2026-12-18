import type { Node } from "../../../notch-node.d.ts";

function getByPath(obj: Record<string, unknown>, path: string): unknown {
  let curr: unknown = obj;
  for (const seg of path.split(".")) {
    if (typeof curr !== "object" || curr === null) return undefined;
    curr = (curr as Record<string, unknown>)[seg];
  }
  return curr;
}

const sortNode: Node = {
  async run(ctx) {
    const items = [...ctx.input()];
    const type = (await ctx.param<string>("type")) ?? "field";
    const fieldName = (await ctx.param<string | undefined>("fieldName")) ?? "";
    const order = (await ctx.param<string>("order")) ?? "ascending";

    if (type === "random") {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const tmp = items[i]!;
        items[i] = items[j]!;
        items[j] = tmp;
      }
      return items;
    }

    const dir = order === "descending" ? -1 : 1;
    items.sort((a, b) => {
      const va = fieldName ? getByPath(a.json, fieldName) : a.json;
      const vb = fieldName ? getByPath(b.json, fieldName) : b.json;
      if (va === vb) return 0;
      if (va === undefined || va === null) return 1;
      if (vb === undefined || vb === null) return -1;
      return (
        String(va).localeCompare(String(vb), undefined, { numeric: true }) * dir
      );
    });
    return items;
  },
};

export default sortNode;
