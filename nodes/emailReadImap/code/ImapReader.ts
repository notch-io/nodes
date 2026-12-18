import { ImapFlow } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import type { Item, JsonObject, NodeErrorLike } from "../../../notch-node.d.ts";

export interface ImapConnectionConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  allowUnauthorizedCerts: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ImapFetchOptions {
  mailbox: string;
  batchSize: number;
  postProcessAction: "read" | "nothing";
  unseenOnly: boolean;
  lastSeenUid: number;
  downloadAttachments: boolean;
  maxAttachmentBytes: number;
}

export interface ImapPollResult {
  items: Item[];
  highestUid: number;
}

export interface ImapMailboxLock {
  release(): void;
}

export interface ImapFetchedMessage {
  uid: number;
  source?: Buffer;
}

export interface ImapClientLike {
  connect(): Promise<void>;
  getMailboxLock(path: string): Promise<ImapMailboxLock>;
  search(
    query: { seen?: boolean; all?: boolean },
    options?: { uid?: boolean },
  ): Promise<number[] | false>;
  fetch(
    range: number[],
    query: { source: boolean; uid: boolean },
    options?: { uid?: boolean },
  ): AsyncIterable<ImapFetchedMessage>;
  messageFlagsAdd(
    range: number[],
    flags: string[],
    options?: { uid?: boolean },
  ): Promise<boolean>;
  logout(): Promise<void>;
  close(): void;
}

export type ImapClientFactory = (
  config: ImapConnectionConfig,
) => ImapClientLike;

const retryableNetworkCodes = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
]);

/** Creates a NodeError with explicit code and retryability. */
export function createImapError(
  message: string,
  code: string | number,
  retryable: boolean,
): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = code;
  err.retryable = retryable;
  return err;
}

/** Creates a non-retryable validation NodeError for malformed IMAP inputs. */
export function createInputError(message: string): NodeErrorLike {
  return createImapError(message, "INVALID_INPUT", false);
}

function wrapImapError(err: unknown): NodeErrorLike {
  if (err instanceof Error && err.name === "NodeError") {
    return err as NodeErrorLike;
  }
  const e = err as {
    message?: string;
    code?: string | number;
    authenticationFailed?: boolean;
  };
  const message = e?.message ?? String(err);
  const code =
    e?.code ?? (e?.authenticationFailed ? "AUTH_FAILED" : "IMAP_ERROR");
  const retryable = e?.authenticationFailed
    ? false
    : typeof code === "string" && retryableNetworkCodes.has(code);
  return createImapError(message, code, retryable);
}

function defaultClientFactory(config: ImapConnectionConfig): ImapClientLike {
  return new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: {
      user: config.user,
      pass: config.password,
    },
    tls: config.allowUnauthorizedCerts
      ? { rejectUnauthorized: false }
      : undefined,
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
    logger: false,
  }) as unknown as ImapClientLike;
}

function formatAddressField(
  addr: AddressObject | AddressObject[] | undefined,
): string[] {
  if (!addr) return [];
  const list = Array.isArray(addr) ? addr : [addr];
  const formatted: string[] = [];
  for (const entry of list) {
    for (const item of entry.value ?? []) {
      if (item.address) {
        formatted.push(
          item.name ? `${item.name} <${item.address}>` : item.address,
        );
      }
    }
  }
  return formatted;
}

/** Connects to an IMAP mailbox, fetches new emails, parses MIME, and optionally marks them Seen. */
export async function pollImapMailbox(
  config: ImapConnectionConfig,
  options: ImapFetchOptions,
  clientFactory: ImapClientFactory = defaultClientFactory,
): Promise<ImapPollResult> {
  if (config.signal?.aborted) {
    throw createImapError(
      "IMAP poll aborted before connect",
      "ABORT_ERR",
      false,
    );
  }

  const client = clientFactory(config);
  const onAbort = () => {
    try {
      client.close();
    } catch {
      // ignore close errors on abort
    }
  };
  config.signal?.addEventListener("abort", onAbort, { once: true });

  let lock: ImapMailboxLock | undefined;
  try {
    await client.connect();
    lock = await client.getMailboxLock(options.mailbox);

    const searchQuery = options.unseenOnly ? { seen: false } : { all: true };
    const found = await client.search(searchQuery, { uid: true });
    const allUids = Array.isArray(found) ? found : [];
    const candidateUids = allUids
      .filter((uid) => uid > options.lastSeenUid)
      .sort((a, b) => a - b)
      .slice(0, options.batchSize);

    if (candidateUids.length === 0) {
      return { items: [], highestUid: options.lastSeenUid };
    }

    const items: Item[] = [];
    const fetchedUids: number[] = [];
    let highestUid = options.lastSeenUid;

    for await (const msg of client.fetch(
      candidateUids,
      { source: true, uid: true },
      { uid: true },
    )) {
      if (config.signal?.aborted) {
        throw createImapError(
          "IMAP poll aborted during fetch",
          "ABORT_ERR",
          false,
        );
      }

      if (msg.uid > highestUid) {
        highestUid = msg.uid;
      }
      fetchedUids.push(msg.uid);

      if (!msg.source) continue;
      const parsed = await simpleParser(msg.source);

      const headers: JsonObject = {};
      for (const line of parsed.headerLines ?? []) {
        headers[line.key] = line.line;
      }

      const attachments: JsonObject[] = (parsed.attachments ?? []).map(
        (att) => {
          const entry: JsonObject = {
            filename: att.filename ?? "attachment",
            contentType: att.contentType ?? "application/octet-stream",
            size: att.size ?? att.content.byteLength,
          };
          if (options.downloadAttachments) {
            if (att.content.byteLength > options.maxAttachmentBytes) {
              throw createImapError(
                `Attachment "${entry.filename}" exceeded maxAttachmentBytes (${options.maxAttachmentBytes})`,
                "MAX_BYTES_EXCEEDED",
                false,
              );
            }
            entry.contentBase64 = att.content.toString("base64");
          }
          return entry;
        },
      );

      items.push({
        json: {
          uid: msg.uid,
          mailbox: options.mailbox,
          messageId: parsed.messageId ?? null,
          subject: parsed.subject ?? "",
          date: parsed.date ? parsed.date.toISOString() : null,
          from: formatAddressField(parsed.from),
          to: formatAddressField(parsed.to),
          cc: formatAddressField(parsed.cc),
          replyTo: formatAddressField(parsed.replyTo),
          text: parsed.text ?? "",
          html: typeof parsed.html === "string" ? parsed.html : "",
          headers,
          attachments,
        },
      });
    }

    if (options.postProcessAction === "read" && fetchedUids.length > 0) {
      await client.messageFlagsAdd(fetchedUids, ["\\Seen"], { uid: true });
    }

    return { items, highestUid };
  } catch (err) {
    throw wrapImapError(err);
  } finally {
    config.signal?.removeEventListener("abort", onAbort);
    try {
      lock?.release();
    } catch {
      // ignore lock release error
    }
    try {
      await client.logout();
    } catch {
      try {
        client.close();
      } catch {
        // ignore close error
      }
    }
  }
}
