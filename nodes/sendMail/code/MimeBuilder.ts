import type { NodeErrorLike } from "../../../notch-node.d.ts";

export interface ParsedAddress {
  name?: string;
  address: string;
}

export interface MimeAttachment {
  filename: string;
  mimeType: string;
  content: Uint8Array;
  cid?: string;
}

export interface MimeMessageInput {
  from: ParsedAddress;
  to: ParsedAddress[];
  cc: ParsedAddress[];
  replyTo: ParsedAddress[];
  subject: string;
  format: "text" | "html" | "both";
  text: string;
  html: string;
  headers?: Record<string, string>;
  attachments?: MimeAttachment[];
  inlineAttachments?: MimeAttachment[];
}

export interface BuiltMimeMessage {
  messageId: string;
  rawMessage: string;
  dotStuffed: string;
}

const textEncoder = new TextEncoder();

function createValidationError(message: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = "INVALID_INPUT";
  err.retryable = false;
  return err;
}

/** Rejects CR, LF, or NUL bytes in header values to prevent SMTP header injection. */
export function assertNoHeaderInjection(value: string, fieldName: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw createValidationError(`Invalid control character (CR/LF/NUL) in ${fieldName}`);
  }
  return value;
}

/** Splits a comma-separated address list while respecting quoted display names. */
function splitAddressTokens(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }
    if (ch === "," && !inQuotes) {
      const trimmed = current.trim();
      if (trimmed) tokens.push(trimmed);
      current = "";
      continue;
    }
    current += ch;
  }

  const last = current.trim();
  if (last) tokens.push(last);
  return tokens;
}

/** Parses a single address like "Alex <alex@example.com>" or "alex@example.com". */
export function parseAddress(raw: string, fieldName = "address"): ParsedAddress {
  const cleaned = assertNoHeaderInjection(raw, fieldName).trim();
  if (!cleaned) {
    throw createValidationError(`Empty email address in ${fieldName}`);
  }

  const angleMatch = cleaned.match(/^(.*)<([^<>]+)>$/);
  if (angleMatch) {
    let name = angleMatch[1].trim();
    const address = angleMatch[2].trim();
    if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) {
      name = name.slice(1, -1).replace(/\\(["\\])/g, "$1");
    }
    if (!isValidEmailAddress(address)) {
      throw createValidationError(`Invalid email address "${address}" in ${fieldName}`);
    }
    return name ? { name, address } : { address };
  }

  if (!isValidEmailAddress(cleaned)) {
    throw createValidationError(`Invalid email address "${cleaned}" in ${fieldName}`);
  }
  return { address: cleaned };
}

function isValidEmailAddress(address: string): boolean {
  if (!address || /\s/.test(address)) return false;
  const atIndex = address.indexOf("@");
  if (atIndex <= 0 || atIndex !== address.lastIndexOf("@")) return false;
  const domain = address.slice(atIndex + 1);
  return domain.length > 0 && !domain.startsWith(".") && !domain.endsWith(".");
}

/** Parses a string, comma-separated string, or array of strings into ParsedAddress[]. */
export function parseAddressList(input: unknown, fieldName = "address"): ParsedAddress[] {
  if (input === undefined || input === null || input === "") {
    return [];
  }

  if (Array.isArray(input)) {
    const result: ParsedAddress[] = [];
    for (const entry of input) {
      if (typeof entry !== "string") {
        throw createValidationError(`Expected string address in ${fieldName}`);
      }
      for (const token of splitAddressTokens(entry)) {
        result.push(parseAddress(token, fieldName));
      }
    }
    return result;
  }

  if (typeof input === "string") {
    return splitAddressTokens(input).map((token) => parseAddress(token, fieldName));
  }

  throw createValidationError(`Expected string or string[] for ${fieldName}`);
}

/** Encodes non-ASCII header text as RFC 2047 UTF-8 Base64 words. */
export function encodeMimeWord(value: string): string {
  if (/^[\x20-\x7E]*$/.test(value)) {
    return value;
  }
  const encoded = Buffer.from(textEncoder.encode(value)).toString("base64");
  return `=?UTF-8?B?${encoded}?=`;
}

function formatSingleAddress(addr: ParsedAddress): string {
  if (!addr.name) {
    return addr.address;
  }
  if (/^[\x20-\x7E]*$/.test(addr.name)) {
    const escaped = addr.name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}" <${addr.address}>`;
  }
  return `${encodeMimeWord(addr.name)} <${addr.address}>`;
}

function formatFilenameParam(filename: string): string {
  const safe = assertNoHeaderInjection(filename || "attachment", "attachment filename").replace(
    /["\\]/g,
    "_",
  );
  if (/^[\x20-\x7E]*$/.test(safe)) {
    return `"${safe}"`;
  }
  return `"${encodeMimeWord(safe)}"`;
}

/** Encodes bytes as base64 wrapped at 76 characters per line with CRLF. */
export function encodeBase64Lines(bytes: Uint8Array): string {
  const b64 = Buffer.from(bytes).toString("base64");
  if (b64.length === 0) return "";
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76));
  }
  return lines.join("\r\n");
}

function encodeTextPart(contentType: "text/plain" | "text/html", body: string): string {
  const bytes = textEncoder.encode(body);
  return [
    `Content-Type: ${contentType}; charset=utf-8`,
    "Content-Transfer-Encoding: base64",
    "",
    encodeBase64Lines(bytes),
  ].join("\r\n");
}

function encodeAttachmentPart(attachment: MimeAttachment, inline: boolean): string {
  const mimeType = assertNoHeaderInjection(
    attachment.mimeType || "application/octet-stream",
    "attachment mimeType",
  );
  const filenameParam = formatFilenameParam(attachment.filename);
  const disposition = inline ? "inline" : "attachment";
  const headers = [
    `Content-Type: ${mimeType}; name=${filenameParam}`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: ${disposition}; filename=${filenameParam}`,
  ];

  if (inline && attachment.cid) {
    const cleanCid = assertNoHeaderInjection(attachment.cid, "attachment cid").replace(/[<>]/g, "");
    headers.push(`Content-ID: <${cleanCid}>`);
  }

  return [...headers, "", encodeBase64Lines(attachment.content)].join("\r\n");
}

function wrapMultipart(subtype: "alternative" | "related" | "mixed", parts: string[]): string {
  const boundary = `----=_Notch_${crypto.randomUUID().replace(/-/g, "")}`;
  const body = parts.map((part) => `--${boundary}\r\n${part}`).join("\r\n");
  return [
    `Content-Type: multipart/${subtype}; boundary="${boundary}"`,
    "",
    `${body}\r\n--${boundary}--`,
  ].join("\r\n");
}

/** Applies RFC 5321 dot-stuffing and appends the SMTP DATA terminator. */
export function dotStuffMessage(rawMessage: string): string {
  const normalized = rawMessage.replace(/\r\n|\r|\n/g, "\r\n");
  const lines = normalized.split("\r\n");
  const stuffed = lines.map((line) => (line.startsWith(".") ? `.${line}` : line)).join("\r\n");
  return stuffed.endsWith("\r\n") ? `${stuffed}.\r\n` : `${stuffed}\r\n.\r\n`;
}

const reservedHeaders = new Set([
  "from",
  "to",
  "cc",
  "bcc",
  "reply-to",
  "subject",
  "date",
  "message-id",
  "mime-version",
  "content-type",
  "content-transfer-encoding",
]);

/** Builds a complete RFC 5322 / MIME email and its dot-stuffed SMTP DATA payload. */
export function buildMimeMessage(input: MimeMessageInput): BuiltMimeMessage {
  const senderDomain = input.from.address.split("@")[1] || "localhost";
  const messageId = `<${crypto.randomUUID()}@${senderDomain}>`;
  const subject = encodeMimeWord(assertNoHeaderInjection(input.subject ?? "", "subject"));

  const headerLines: string[] = [
    `From: ${formatSingleAddress(input.from)}`,
    `To: ${input.to.map(formatSingleAddress).join(", ")}`,
  ];

  if (input.cc.length > 0) {
    headerLines.push(`Cc: ${input.cc.map(formatSingleAddress).join(", ")}`);
  }
  if (input.replyTo.length > 0) {
    headerLines.push(`Reply-To: ${input.replyTo.map(formatSingleAddress).join(", ")}`);
  }

  headerLines.push(`Subject: ${subject}`);
  headerLines.push(`Date: ${new Date().toUTCString()}`);
  headerLines.push(`Message-ID: ${messageId}`);
  headerLines.push("MIME-Version: 1.0");

  if (input.headers) {
    for (const [key, value] of Object.entries(input.headers)) {
      const cleanKey = assertNoHeaderInjection(key, "header name").trim();
      if (!cleanKey || reservedHeaders.has(cleanKey.toLowerCase())) {
        continue;
      }
      if (!/^[A-Za-z0-9-]+$/.test(cleanKey)) {
        throw createValidationError(`Invalid custom header name "${cleanKey}"`);
      }
      const cleanValue = assertNoHeaderInjection(String(value), `header "${cleanKey}"`);
      headerLines.push(`${cleanKey}: ${cleanValue}`);
    }
  }

  let bodyEntity: string;
  if (input.format === "html") {
    bodyEntity = encodeTextPart("text/html", input.html);
  } else if (input.format === "both") {
    bodyEntity = wrapMultipart("alternative", [
      encodeTextPart("text/plain", input.text),
      encodeTextPart("text/html", input.html),
    ]);
  } else {
    bodyEntity = encodeTextPart("text/plain", input.text);
  }

  const inlineList = input.inlineAttachments ?? [];
  if (inlineList.length > 0) {
    const relatedParts = [
      bodyEntity,
      ...inlineList.map((att) => encodeAttachmentPart(att, true)),
    ];
    bodyEntity = wrapMultipart("related", relatedParts);
  }

  const fileList = input.attachments ?? [];
  if (fileList.length > 0) {
    const mixedParts = [
      bodyEntity,
      ...fileList.map((att) => encodeAttachmentPart(att, false)),
    ];
    bodyEntity = wrapMultipart("mixed", mixedParts);
  }

  const rawMessage = `${headerLines.join("\r\n")}\r\n${bodyEntity}`;
  return {
    messageId,
    rawMessage,
    dotStuffed: dotStuffMessage(rawMessage),
  };
}
