import type Mail from "nodemailer/lib/mailer";
import type {
  Item,
  JsonObject,
  Node,
  RunContext,
} from "../../../notch-node.d.ts";
import {
  assertNoHeaderInjection,
  createInputError,
  parseAddress,
  parseAddressList,
  toNodemailerAddress,
} from "./AddressUtils";
import { sendSmtpMail } from "./SmtpTransport";

export {
  assertNoHeaderInjection,
  parseAddress,
  parseAddressList,
  type ParsedAddress,
} from "./AddressUtils";
export {
  sendSmtpMail,
  type SmtpConnectionConfig,
  type SmtpRejectedRecipient,
  type SmtpSendResult,
} from "./SmtpTransport";

function normalizeBinaryKeys(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) {
    return value
      .map((entry) => String(entry).trim())
      .filter((entry) => entry.length > 0);
  }
  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  throw createInputError(
    "Attachment property list must be a string[] or comma-separated string",
  );
}

async function resolveBinaryAttachments(
  ctx: RunContext,
  item: Item,
  keys: string[],
  inline: boolean,
): Promise<Mail.Attachment[]> {
  if (keys.length === 0) return [];
  const binaryMap = item.binary ?? {};
  const resolved: Mail.Attachment[] = [];

  for (const key of keys) {
    const ref = binaryMap[key];
    if (!ref) {
      throw createInputError(
        `Binary property "${key}" not found on input item`,
      );
    }
    const content = await ctx.binary.read(ref);
    resolved.push({
      filename: ref.fileName || key,
      contentType: ref.mimeType || "application/octet-stream",
      content: Buffer.from(content),
      ...(inline ? { cid: key } : {}),
    });
  }

  return resolved;
}

function sanitizeHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const safeKey = assertNoHeaderInjection(key, "header name").trim();
    if (!safeKey) continue;
    sanitized[safeKey] = assertNoHeaderInjection(
      String(value),
      `header "${safeKey}"`,
    );
  }
  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

const sendMailNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, index) => {
      const host = (await ctx.param<string>("host", index))?.trim();
      if (!host) {
        throw createInputError("SMTP host is required");
      }

      const port = (await ctx.param<number>("port", index)) ?? 465;
      const secure = (await ctx.param<boolean>("secure", index)) ?? true;
      const disableStartTls =
        (await ctx.param<boolean>("disableStartTls", index)) ?? false;
      const requireTls =
        (await ctx.param<boolean>("requireTls", index)) ?? false;
      const user = await ctx.param<string>("user", index);
      const password = await ctx.param<string>("password", index);
      const clientHostName = await ctx.param<string>("clientHostName", index);
      const allowUnauthorizedCerts =
        (await ctx.param<boolean>("allowUnauthorizedCerts", index)) ?? false;
      const timeoutMs = (await ctx.param<number>("timeoutMs", index)) ?? 30000;

      const fromRaw = await ctx.param<string>("from", index);
      const from = parseAddress(fromRaw ?? "", "from");

      const to = parseAddressList(await ctx.param("to", index), "to");
      const cc = parseAddressList(await ctx.param("cc", index), "cc");
      const bcc = parseAddressList(await ctx.param("bcc", index), "bcc");
      const replyTo = parseAddressList(
        await ctx.param("replyTo", index),
        "replyTo",
      );

      if (to.length + cc.length + bcc.length === 0) {
        throw createInputError(
          "At least one recipient (to, cc, or bcc) is required",
        );
      }

      const subject = assertNoHeaderInjection(
        (await ctx.param<string>("subject", index)) ?? "",
        "subject",
      );
      const formatRaw = (await ctx.param<string>("format", index)) ?? "text";
      const format =
        formatRaw === "html" || formatRaw === "both"
          ? formatRaw
          : ("text" as const);
      const text = (await ctx.param<string>("text", index)) ?? "";
      const html = (await ctx.param<string>("html", index)) ?? "";
      const headers = sanitizeHeaders(
        await ctx.param<Record<string, string>>("headers", index),
      );

      const attachmentKeys = normalizeBinaryKeys(
        await ctx.param("attachments", index),
      );
      const inlineKeys = normalizeBinaryKeys(
        await ctx.param("inlineAttachments", index),
      );

      const attachments = [
        ...(await resolveBinaryAttachments(ctx, item, attachmentKeys, false)),
        ...(await resolveBinaryAttachments(ctx, item, inlineKeys, true)),
      ];

      const mailOptions: Mail.Options = {
        from: toNodemailerAddress(from),
        to: to.map(toNodemailerAddress),
        ...(cc.length > 0 ? { cc: cc.map(toNodemailerAddress) } : {}),
        ...(bcc.length > 0 ? { bcc: bcc.map(toNodemailerAddress) } : {}),
        ...(replyTo.length > 0
          ? { replyTo: replyTo.map(toNodemailerAddress) }
          : {}),
        subject,
        ...(format === "text" || format === "both" ? { text } : {}),
        ...(format === "html" || format === "both" ? { html } : {}),
        ...(headers ? { headers } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
      };

      const result = await sendSmtpMail(
        {
          host,
          port,
          secure,
          disableStartTls,
          requireTls,
          user: user || undefined,
          password: password || undefined,
          clientHostName: clientHostName || undefined,
          allowUnauthorizedCerts,
          timeoutMs,
          signal: ctx.signal,
        },
        mailOptions,
      );

      const rejectedJson: JsonObject[] = result.rejected.map((entry) => ({
        recipient: entry.recipient,
        response: entry.response,
      }));

      return {
        json: {
          messageId: result.messageId,
          accepted: result.accepted,
          rejected: rejectedJson,
          response: result.response,
        },
        from: [{ input: "main", index }],
      };
    });
  },
};

export default sendMailNode;
