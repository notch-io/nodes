import type { JsonValue, Node, NodeErrorLike } from "../../../notch-node.d.ts";

const idempotentMethods = new Set(["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]);

const httpRequestNode: Node = {
  async run(ctx) {
    return ctx.each(async (_item, idx) => {
      const url = await ctx.param<string>("url", idx);
      const method = (
        (await ctx.param<string>("method", idx)) ?? "GET"
      ).toUpperCase();
      const headers =
        (await ctx.param<Record<string, string> | undefined>("headers", idx)) ??
        {};
      const rawBody = await ctx.param<JsonValue | undefined>("body", idx);
      const timeoutMs = (await ctx.param<number>("timeoutMs", idx)) ?? 15000;
      const maxBytes =
        (await ctx.param<number>("maxBytes", idx)) ?? 10 * 1024 * 1024;
      const responseFormat =
        (await ctx.param<string>("responseFormat", idx)) ?? "auto";
      const retryNonIdempotent =
        (await ctx.param<boolean>("retryNonIdempotent", idx)) ?? false;

      const reqHeaders: Record<string, string> = { ...headers };
      let reqBody: string | undefined;
      if (rawBody !== undefined && method !== "GET" && method !== "HEAD") {
        if (typeof rawBody === "string") {
          reqBody = rawBody;
        } else {
          reqBody = JSON.stringify(rawBody);
          if (!reqHeaders["content-type"] && !reqHeaders["Content-Type"]) {
            reqHeaders["content-type"] = "application/json";
          }
        }
      }

      const res = await ctx.http.fetch(url, {
        method,
        headers: reqHeaders,
        ...(reqBody !== undefined ? { body: reqBody } : {}),
        maxBytes,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!res.ok) {
        const errText = (await res.text().catch(() => "")).slice(0, 500);
        const isTransientStatus = res.status === 429 || res.status >= 500;
        const canRetry =
          isTransientStatus &&
          (idempotentMethods.has(method) || retryNonIdempotent);
        const err = new Error(
          `HTTP ${res.status} ${res.statusText}: ${errText}`,
        ) as NodeErrorLike;
        err.name = "NodeError";
        err.code = res.status;
        err.retryable = canRetry;
        throw err;
      }

      const contentType =
        res.headers.get("content-type") ?? "application/octet-stream";
      if (responseFormat === "binary") {
        const bytes = new Uint8Array(await res.arrayBuffer());
        const binRef = await ctx.binary.create(bytes, contentType);
        return {
          json: { status: res.status },
          binary: { data: binRef },
        };
      }

      const text = await res.text();
      let parsedBody: JsonValue = text;
      if (
        responseFormat === "json" ||
        (responseFormat === "auto" && contentType.includes("application/json"))
      ) {
        parsedBody = text ? (JSON.parse(text) as JsonValue) : null;
      }

      return {
        json: {
          status: res.status,
          body: parsedBody,
        },
      };
    });
  },
};

export default httpRequestNode;
