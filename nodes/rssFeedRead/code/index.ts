import type { Item, Node, NodeErrorLike } from "../../../notch-node.d.ts";

function decodeXml(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i").exec(
    block,
  );
  return match?.[1] ? decodeXml(match[1]) : "";
}

const rssFeedReadNode: Node = {
  async run(ctx) {
    const url = await ctx.param<string>("url");
    const limit = Math.max(
      1,
      Math.floor((await ctx.param<number>("limit")) ?? 20),
    );
    const timeoutMs = (await ctx.param<number>("timeoutMs")) ?? 15000;
    const maxBytes = (await ctx.param<number>("maxBytes")) ?? 10 * 1024 * 1024;

    const res = await ctx.http.fetch(url, {
      maxBytes,
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const err = new Error(
        `RSS fetch failed: HTTP ${res.status}`,
      ) as NodeErrorLike;
      err.name = "NodeError";
      err.code = res.status;
      err.retryable = res.status === 429 || res.status >= 500;
      throw err;
    }

    const xml = await res.text();
    const out: Item[] = [];
    const itemRegex = /<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi;
    let m: RegExpExecArray | null;
    while ((m = itemRegex.exec(xml)) !== null && out.length < limit) {
      const block = m[1]!;
      const title = extractTag(block, "title");
      const linkMatch = /<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
      const link = linkMatch?.[1] ?? extractTag(block, "link");
      const pubDate =
        extractTag(block, "pubDate") ||
        extractTag(block, "published") ||
        extractTag(block, "updated");
      const guid = extractTag(block, "guid") || extractTag(block, "id") || link;
      out.push({
        json: { title, link, pubDate, guid },
      });
    }
    return out;
  },
};

export default rssFeedReadNode;
