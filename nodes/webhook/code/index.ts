import type { JsonValue, Node } from "../../../notch-node.d.ts";

const webhookNode: Node = {
  async handle(ctx) {
    const authType = (await ctx.param<string>("authType")) ?? "none";
    const authHeader = (
      (await ctx.param<string>("authHeader")) ?? "x-webhook-secret"
    ).toLowerCase();
    const secret = (await ctx.param<string | undefined>("secret")) ?? "";
    const responseStatus = (await ctx.param<number>("responseStatus")) ?? 202;

    const { headers, query, rawBody } = ctx.request;
    const body = ctx.request.json();

    if (authType !== "none") {
      if (!secret) {
        return {
          response: {
            status: 500,
            body: { ok: false, error: "Webhook secret is not configured" },
          },
        };
      }

      if (
        authType === "header" &&
        !ctx.safeEqual(headers[authHeader] ?? "", secret)
      ) {
        return {
          response: { status: 401, body: { ok: false, error: "Unauthorized" } },
        };
      }

      if (authType === "bearer") {
        const authValue = headers.authorization ?? "";
        if (!ctx.safeEqual(authValue, `Bearer ${secret}`)) {
          return {
            response: {
              status: 401,
              body: { ok: false, error: "Unauthorized" },
            },
          };
        }
      }

      if (authType === "hmac") {
        const sig = headers[authHeader] ?? "";
        const expectedHex = Array.from(
          ctx.hmac("sha256", secret, rawBody),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
        const normalizedSig = sig
          .replace(/^sha(?:256|512)=/i, "")
          .trim()
          .toLowerCase();
        if (!sig || !ctx.safeEqual(expectedHex, normalizedSig)) {
          return {
            response: {
              status: 401,
              body: { ok: false, error: "Invalid HMAC signature" },
            },
          };
        }
      }
    }

    const sanitizedHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      const lower = k.toLowerCase();
      if (
        lower === "authorization" ||
        lower === "cookie" ||
        (authType !== "none" && lower === authHeader)
      ) {
        continue;
      }
      sanitizedHeaders[k] = v;
    }

    return {
      items: [
        {
          json: {
            headers: sanitizedHeaders as JsonValue,
            query: query as JsonValue,
            body,
          },
        },
      ],
      response: {
        status: responseStatus,
        body: { ok: true },
      },
    };
  },
};

export default webhookNode;
