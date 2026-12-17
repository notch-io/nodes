import type {
  Item,
  JsonObject,
  Node,
  NodeErrorLike,
  RunContext,
} from "../../../notch-node.d.ts";
import {
  buildMimeMessage,
  parseAddress,
  parseAddressList,
  type MimeAttachment,
} from "./MimeBuilder.ts";
import { sendSmtpMail } from "./SmtpClient.ts";

export {
  assertNoHeaderInjection,
  buildMimeMessage,
  dotStuffMessage,
  encodeBase64Lines,
  encodeMimeWord,
  parseAddress,
  parseAddressList,
  type BuiltMimeMessage,
  type MimeAttachment,
  type MimeMessageInput,
  type ParsedAddress,
} from "./MimeBuilder.ts";
export {
  sendSmtpMail,
  type SmtpConnectionConfig,
  type SmtpRejectedRecipient,
  type SmtpSendRequest,
  type SmtpSendResult,
} from "./SmtpClient.ts";

function createInputError(message: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = "INVALID_INPUT";
  err.retryable = false;
  return err;
}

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
  throw createInputError("Attachment property list must be a string[] or comma-separated string");
}

async function resolveBinaryAttachments(
  ctx: RunContext,
  item: Item,
  keys: string[],
  inline: boolean,
): Promise<MimeAttachment[]> {
  if (keys.length === 0) return [];
  const binaryMap = item.binary ?? {};
  const resolved: MimeAttachment[] = [];

  for (const key of keys) {
    const ref = binaryMap[key];
    if (!ref) {
      throw createInputError(`Binary property "${key}" not found on input item`);
    }
    const content = await ctx.binary.read(ref);
    resolved.push({
      filename: ref.fileName || key,
      mimeType: ref.mimeType || "application/octet-stream",
      content,
      ...(inline ? { cid: key } : {}),
    });
  }

  return resolved;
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
      const disableStartTls = (await ctx.param<boolean>("disableStartTls", index)) ?? false;
      const requireTls = (await ctx.param<boolean>("requireTls", index)) ?? false;
      const user = await ctx.param<string | undefined>("user", index);
      const password = await ctx.param<string | undefined>("password", index);
      const clientHostName = await ctx.param<string | undefined>("clientHostName", index);
      const allowUnauthorizedCerts =
        (await ctx.param<boolean>("allowUnauthorizedCerts", index)) ?? false;
      const timeoutMs = (await ctx.param<number>("timeoutMs", index)) ?? 30000;

      const fromRaw = await ctx.param<string>("from", index);
      const from = parseAddress(fromRaw ?? "", "from");

      const to = parseAddressList(await ctx.param("to", index), "to");
      const cc = parseAddressList(await ctx.param("cc", index), "cc");
      const bcc = parseAddressList(await ctx.param("bcc", index), "bcc");
      const replyTo = parseAddressList(await ctx.param("replyTo", index), "replyTo");

      const allRecipients = [...to, ...cc, ...bcc].map((entry) => entry.address);
      if (allRecipients.length === 0) {
        throw createInputError("At least one recipient (to, cc, or bcc) is required");
      }

      const subject = (await ctx.param<string>("subject", index)) ?? "";
      const formatRaw = (await ctx.param<string>("format", index)) ?? "text";
      const format =
        formatRaw === "html" || formatRaw === "both" ? formatRaw : ("text" as const);
      const text = (await ctx.param<string>("text", index)) ?? "";
      const html = (await ctx.param<string>("html", index)) ?? "";
      const headers = await ctx.param<Record<string, string> | undefined>("headers", index);

      const attachmentKeys = normalizeBinaryKeys(await ctx.param("attachments", index));
      const inlineKeys = normalizeBinaryKeys(await ctx.param("inlineAttachments", index));

      const attachments = await resolveBinaryAttachments(ctx, item, attachmentKeys, false);
      const inlineAttachments = await resolveBinaryAttachments(ctx, item, inlineKeys, true);

      const mime = buildMimeMessage({
        from,
        to,
        cc,
        replyTo,
        subject,
        format,
        text,
        html,
        headers,
        attachments,
        inlineAttachments,
      });

      const result = await sendSmtpMail({
        config: {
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
        envelopeFrom: from.address,
        recipients: allRecipients,
        dotStuffedMessage: mime.dotStuffed,
      });

      const rejectedJson: JsonObject[] = result.rejected.map((entry) => ({
        recipient: entry.recipient,
        response: entry.response,
      }));

      return {
        json: {
          messageId: mime.messageId,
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
