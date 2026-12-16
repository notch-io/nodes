/**
 * `webhook` node — verifies incoming HTTP requests and emits request items.
 *
 * @module @notch/nodes-base/webhook
 */


import { timingSafeEqual } from "node:crypto";

function constantTimeEqual(a: string, b: string): boolean {
  const hashA = new Bun.CryptoHasher("sha256").update(a).digest();
  const hashB = new Bun.CryptoHasher("sha256").update(b).digest();
  return timingSafeEqual(hashA, hashB);
}

const webhookNode: INodeType = {
  async webhook() {
    const authType = this.getNodeParameter<string>("authType", "none");
    const authHeader = this.getNodeParameter<string>(
      "authHeader",
      "x-webhook-secret",
    ).toLowerCase();
    const secret = this.getNodeParameter<string>("secret", "");
    const responseStatus = this.getNodeParameter<number>("responseStatus", 200);

    const headers = this.getHeaderData();
    const query = this.getQueryData();
    const body = this.getBodyData();
    const rawBody = this.getRawBody();

    if (authType !== "none") {
      if (!secret) {
        return {
          webhookResponse: {
            status: 500,
            body: { ok: false, error: "Webhook secret is not configured" },
          },
        };
      }

      if (
        authType === "header" &&
        !constantTimeEqual(headers[authHeader] ?? "", secret)
      ) {
        return {
          webhookResponse: {
            status: 401,
            body: { ok: false, error: "Unauthorized" },
          },
        };
      }

      if (authType === "bearer") {
        const authValue = headers.authorization ?? "";
        if (!constantTimeEqual(authValue, `Bearer ${secret}`)) {
          return {
            webhookResponse: {
              status: 401,
              body: { ok: false, error: "Unauthorized" },
            },
          };
        }
      }

      if (authType === "hmac") {
        const sig = headers[authHeader] ?? "";
        if (!sig || !this.verifyHmac(rawBody, sig, secret, "sha256")) {
          return {
            webhookResponse: {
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
      workflowData: [
        [
          {
            json: {
              headers: sanitizedHeaders as JsonValue,
              query: query as JsonValue,
              body,
            },
          },
        ],
      ],
      webhookResponse: {
        status: responseStatus,
        body: { ok: true },
      },
    };
  },
};

export default webhookNode;
