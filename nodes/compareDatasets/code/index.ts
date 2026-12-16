import type { Item, Node } from "../../../notch-node.d.ts";

const compareDatasetsNode: Node = {
  async run(ctx) {
    const aItems = ctx.input("in0");
    const bItems = ctx.input("in1");
    const matchField = await ctx.param<string>("matchField");

    const bByKey = new Map<string, { item: Item; matched: boolean }>();
    for (const b of bItems) {
      bByKey.set(String(b.json[matchField]), { item: b, matched: false });
    }

    const onlyInA: Item[] = [];
    const same: Item[] = [];
    const different: Item[] = [];
    const onlyInB: Item[] = [];

    for (const a of aItems) {
      const key = String(a.json[matchField]);
      const match = bByKey.get(key);
      if (!match) {
        onlyInA.push(a);
        continue;
      }
      match.matched = true;
      if (JSON.stringify(a.json) === JSON.stringify(match.item.json)) {
        same.push(a);
      } else {
        different.push({ json: { a: a.json, b: match.item.json } });
      }
    }

    for (const entry of bByKey.values()) {
      if (!entry.matched) {
        onlyInB.push(entry.item);
      }
    }

    return { onlyInA, same, different, onlyInB };
  },
};

export default compareDatasetsNode;
