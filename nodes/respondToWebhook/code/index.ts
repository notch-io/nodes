import type { JsonValue, Node } from "../../../notch-node.d.ts";

const respondToWebhookNode: Node = {
  async run(ctx) {
    const items = ctx.input();
    const respondWith = (await ctx.param<string>("respondWith")) ?? "json";
    const status = (await ctx.param<number>("responseCode")) ?? 200;
    const headers = await ctx.param<Record<string, string> | undefined>(
      "responseHeaders",
    );

    let body: JsonValue = { ok: true };
    if (respondWith === "json" || respondWith === "text") {
      body = (await ctx.param<JsonValue>("responseBody")) ?? { ok: true };
    } else if (respondWith === "firstItem") {
      body = items[0]?.json ?? {};
    } else if (respondWith === "allItems") {
      body = items.map((i) => i.json);
    } else if (respondWith === "noData") {
      body = null;
    }

    ctx.respond({
      status,
      ...(headers ? { headers } : {}),
      body,
    });
    return [...items];
  },
};

export default respondToWebhookNode;
