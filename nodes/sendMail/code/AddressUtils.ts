import type { NodeErrorLike } from "../../../notch-node.d.ts";

export interface ParsedAddress {
  name?: string;
  address: string;
}

/** Creates a non-retryable validation NodeError for malformed mail inputs. */
export function createInputError(message: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = "INVALID_INPUT";
  err.retryable = false;
  return err;
}

/** Rejects CR, LF, or NUL bytes in header values to prevent SMTP header injection. */
export function assertNoHeaderInjection(
  value: string,
  fieldName: string,
): string {
  if (/[\r\n\0]/.test(value)) {
    throw createInputError(
      `Invalid control character (CR/LF/NUL) in ${fieldName}`,
    );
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

function isValidEmailAddress(address: string): boolean {
  if (!address || /\s/.test(address)) return false;
  const atIndex = address.indexOf("@");
  if (atIndex <= 0 || atIndex !== address.lastIndexOf("@")) return false;
  const domain = address.slice(atIndex + 1);
  return domain.length > 0 && !domain.startsWith(".") && !domain.endsWith(".");
}

/** Parses a single address like "Alex <alex@example.com>" or "alex@example.com". */
export function parseAddress(
  raw: string,
  fieldName = "address",
): ParsedAddress {
  const cleaned = assertNoHeaderInjection(raw, fieldName).trim();
  if (!cleaned) {
    throw createInputError(`Empty email address in ${fieldName}`);
  }

  const angleMatch = cleaned.match(/^(.*)<([^<>]+)>$/);
  if (angleMatch) {
    let name = angleMatch[1].trim();
    const address = angleMatch[2].trim();
    if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) {
      name = name.slice(1, -1).replace(/\\(["\\])/g, "$1");
    }
    if (!isValidEmailAddress(address)) {
      throw createInputError(
        `Invalid email address "${address}" in ${fieldName}`,
      );
    }
    return name ? { name, address } : { address };
  }

  if (!isValidEmailAddress(cleaned)) {
    throw createInputError(
      `Invalid email address "${cleaned}" in ${fieldName}`,
    );
  }
  return { address: cleaned };
}

/** Parses a string, comma-separated string, or array of strings into ParsedAddress[]. */
export function parseAddressList(
  input: unknown,
  fieldName = "address",
): ParsedAddress[] {
  if (input === undefined || input === null || input === "") {
    return [];
  }

  if (Array.isArray(input)) {
    const result: ParsedAddress[] = [];
    for (const entry of input) {
      if (typeof entry !== "string") {
        throw createInputError(`Expected string address in ${fieldName}`);
      }
      for (const token of splitAddressTokens(entry)) {
        result.push(parseAddress(token, fieldName));
      }
    }
    return result;
  }

  if (typeof input === "string") {
    return splitAddressTokens(input).map((token) =>
      parseAddress(token, fieldName),
    );
  }

  throw createInputError(`Expected string or string[] for ${fieldName}`);
}

/** Converts a ParsedAddress into a nodemailer address object or plain string. */
export function toNodemailerAddress(
  addr: ParsedAddress,
): string | { name: string; address: string } {
  return addr.name ? { name: addr.name, address: addr.address } : addr.address;
}
