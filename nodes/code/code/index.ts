import type {
  Item,
  JsonObject,
  JsonValue,
  Node,
} from "../../../notch-node.d.ts";

const codeNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    const jsCode = await ctx.param<string>("jsCode");
    const wrapped = `const items = input;\n${jsCode}`;
    const result = await ctx.runJavaScript(
      wrapped,
      items as unknown as JsonValue,
    );
    if (!Array.isArray(result)) {
      throw new Error("code node must return an array of items or objects");
    }
    return result.map((entry, idx): Item => {
      if (
        typeof entry === "object" &&
        entry !== null &&
        !Array.isArray(entry) &&
        "json" in entry &&
        typeof (entry as { json: unknown }).json === "object"
      ) {
        return entry as unknown as Item;
      }
      return {
        json:
          typeof entry === "object" && entry !== null && !Array.isArray(entry)
            ? (entry as JsonObject)
            : { value: entry },
        from:
          items.length > 0
            ? [{ input: "main", index: Math.min(idx, items.length - 1) }]
            : [],
      };
    });
  },
};

export default codeNode;
