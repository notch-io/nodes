import type { Socket } from "bun";
import type { NodeErrorLike } from "../../../notch-node.d.ts";

export interface SmtpConnectionConfig {
  host: string;
  port: number;
  secure: boolean;
  disableStartTls: boolean;
  requireTls: boolean;
  user?: string;
  password?: string;
  clientHostName?: string;
  allowUnauthorizedCerts: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface SmtpSendRequest {
  config: SmtpConnectionConfig;
  envelopeFrom: string;
  recipients: string[];
  dotStuffedMessage: string;
}

export interface SmtpRejectedRecipient {
  recipient: string;
  response: string;
}

export interface SmtpSendResult {
  accepted: string[];
  rejected: SmtpRejectedRecipient[];
  response: string;
}

interface SmtpReply {
  code: number;
  lines: string[];
  raw: string;
}

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

function createSmtpError(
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

function isRetryableSmtpCode(code: number): boolean {
  return code >= 400 && code < 500;
}

function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: string }).code ?? "";
  if (
    code === "ETIMEDOUT" ||
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "EPIPE" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    code === "EAI_AGAIN"
  ) {
    return true;
  }
  const msg = err.message.toLowerCase();
  return msg.includes("timed out") || msg.includes("connection closed") || msg.includes("eof");
}

function wrapError(err: unknown): NodeErrorLike {
  if (err instanceof Error && err.name === "NodeError") {
    return err as NodeErrorLike;
  }
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string | number })?.code ?? "SMTP_ERROR";
  return createSmtpError(message, code, isRetryableNetworkError(err));
}

/** Computes RFC 2104 HMAC-MD5 hex digest using Bun.CryptoHasher for AUTH CRAM-MD5. */
function hmacMd5Hex(key: string, data: Uint8Array): string {
  const blockSize = 64;
  let keyBytes = textEncoder.encode(key);
  if (keyBytes.length > blockSize) {
    keyBytes = new Bun.CryptoHasher("md5").update(keyBytes).digest();
  }

  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);

  const innerPad = new Uint8Array(blockSize);
  const outerPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    innerPad[i] = paddedKey[i] ^ 0x36;
    outerPad[i] = paddedKey[i] ^ 0x5c;
  }

  const innerHash = new Bun.CryptoHasher("md5").update(innerPad).update(data).digest();
  const outerHash = new Bun.CryptoHasher("md5").update(outerPad).update(innerHash).digest();
  return Buffer.from(outerHash).toString("hex");
}

class SmtpSocketSession {
  private socket: Socket<unknown>;
  private buffer = "";
  private closed = false;
  private fatalError: Error | undefined;
  private pendingWaiter:
    | {
        resolve: (reply: SmtpReply) => void;
        reject: (err: Error) => void;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  private readonly timeoutMs: number;
  private readonly signal: AbortSignal | undefined;
  private readonly abortListener: () => void;

  constructor(
    socket: Socket<unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ) {
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.signal = signal;

    this.abortListener = () => {
      const err = createSmtpError("SMTP operation aborted", "ABORT_ERR", false);
      this.failPending(err);
      this.destroy();
    };
    this.signal?.addEventListener("abort", this.abortListener, { once: true });
  }

  static async connect(config: SmtpConnectionConfig): Promise<SmtpSocketSession> {
    if (config.signal?.aborted) {
      throw createSmtpError("SMTP operation aborted before connect", "ABORT_ERR", false);
    }

    let session: SmtpSocketSession | undefined;
    const tlsOptions = {
      serverName: config.host,
      rejectUnauthorized: !config.allowUnauthorizedCerts,
    };

    return new Promise<SmtpSocketSession>((resolve, reject) => {
      let settled = false;
      const connectTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(
            createSmtpError(
              `SMTP connection timed out after ${config.timeoutMs}ms`,
              "ETIMEDOUT",
              true,
            ),
          );
        }
      }, config.timeoutMs);

      const onAbort = () => {
        clearTimeout(connectTimer);
        if (!settled) {
          settled = true;
          reject(createSmtpError("SMTP operation aborted", "ABORT_ERR", false));
        }
      };
      config.signal?.addEventListener("abort", onAbort, { once: true });

      const handlers = {
        data(_socket: Socket<unknown>, chunk: Buffer) {
          session?.onData(chunk);
        },
        close() {
          session?.onClose();
        },
        error(_socket: Socket<unknown>, err: Error) {
          if (!settled) {
            settled = true;
            clearTimeout(connectTimer);
            config.signal?.removeEventListener("abort", onAbort);
            reject(wrapError(err));
          } else {
            session?.onError(err);
          }
        },
      };

      Bun.connect({
        hostname: config.host,
        port: config.port,
        ...(config.secure ? { tls: tlsOptions } : {}),
        socket: handlers,
      })
        .then((socket) => {
          clearTimeout(connectTimer);
          config.signal?.removeEventListener("abort", onAbort);
          if (settled) {
            socket.end();
            return;
          }
          settled = true;
          session = new SmtpSocketSession(socket, config.timeoutMs, config.signal);
          resolve(session);
        })
        .catch((err) => {
          clearTimeout(connectTimer);
          config.signal?.removeEventListener("abort", onAbort);
          if (!settled) {
            settled = true;
            reject(wrapError(err));
          }
        });
    });
  }

  private onData(chunk: Buffer): void {
    this.buffer += textDecoder.decode(chunk, { stream: true });
    this.tryFlushReply();
  }

  private onClose(): void {
    this.closed = true;
    if (this.pendingWaiter) {
      this.failPending(createSmtpError("SMTP connection closed unexpectedly", "ECONNRESET", true));
    }
  }

  private onError(err: Error): void {
    const wrapped = wrapError(err);
    this.fatalError = wrapped;
    if (this.pendingWaiter) {
      this.failPending(wrapped);
    }
  }

  private failPending(err: Error): void {
    if (!this.pendingWaiter) return;
    const waiter = this.pendingWaiter;
    this.pendingWaiter = undefined;
    clearTimeout(waiter.timer);
    waiter.reject(err);
  }

  private parseBufferedReply(): SmtpReply | undefined {
    const lines: string[] = [];
    let scanIndex = 0;

    while (true) {
      const newlineIndex = this.buffer.indexOf("\n", scanIndex);
      if (newlineIndex === -1) {
        return undefined;
      }

      const rawLine = this.buffer.slice(scanIndex, newlineIndex).replace(/\r$/, "");
      scanIndex = newlineIndex + 1;
      lines.push(rawLine);

      const match = rawLine.match(/^(\d{3})([ -])(.*)$/);
      if (!match) {
        throw createSmtpError(`Malformed SMTP reply: "${rawLine}"`, "SMTP_PROTOCOL", false);
      }

      const code = Number(match[1]);
      const separator = match[2];
      if (separator === " ") {
        this.buffer = this.buffer.slice(scanIndex);
        return {
          code,
          lines,
          raw: lines.join("\n"),
        };
      }
    }
  }

  private tryFlushReply(): void {
    if (!this.pendingWaiter) return;
    try {
      const reply = this.parseBufferedReply();
      if (!reply) return;
      const waiter = this.pendingWaiter;
      this.pendingWaiter = undefined;
      clearTimeout(waiter.timer);
      waiter.resolve(reply);
    } catch (err) {
      this.failPending(wrapError(err));
    }
  }

  async readReply(): Promise<SmtpReply> {
    if (this.signal?.aborted) {
      throw createSmtpError("SMTP operation aborted", "ABORT_ERR", false);
    }
    if (this.fatalError) {
      throw this.fatalError;
    }

    const immediate = this.parseBufferedReply();
    if (immediate) return immediate;

    if (this.closed) {
      throw createSmtpError("SMTP connection closed unexpectedly", "ECONNRESET", true);
    }

    return new Promise<SmtpReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingWaiter) {
          this.pendingWaiter = undefined;
          reject(
            createSmtpError(
              `SMTP server response timed out after ${this.timeoutMs}ms`,
              "ETIMEDOUT",
              true,
            ),
          );
        }
      }, this.timeoutMs);

      this.pendingWaiter = { resolve, reject, timer };
    });
  }

  async writeRaw(payload: string): Promise<void> {
    if (this.signal?.aborted) {
      throw createSmtpError("SMTP operation aborted", "ABORT_ERR", false);
    }
    if (this.closed) {
      throw createSmtpError("SMTP connection closed unexpectedly", "ECONNRESET", true);
    }
    const bytes = textEncoder.encode(payload);
    let offset = 0;
    while (offset < bytes.length) {
      const written = this.socket.write(bytes.subarray(offset));
      if (written <= 0) {
        await new Promise<void>((r) => setTimeout(r, 5));
        if (this.closed) {
          throw createSmtpError("SMTP connection closed while writing", "ECONNRESET", true);
        }
      } else {
        offset += written;
      }
    }
  }

  async command(line: string, expectedCodes: number[]): Promise<SmtpReply> {
    await this.writeRaw(`${line}\r\n`);
    const reply = await this.readReply();
    if (!expectedCodes.includes(reply.code)) {
      throw createSmtpError(
        `SMTP command "${line.split(" ")[0]}" failed (${reply.code}): ${reply.raw}`,
        reply.code,
        isRetryableSmtpCode(reply.code),
      );
    }
    return reply;
  }

  upgradeToTls(host: string, allowUnauthorizedCerts: boolean): void {
    const [, tlsSocket] = this.socket.upgradeTLS({
      tls: {
        serverName: host,
        rejectUnauthorized: !allowUnauthorizedCerts,
      },
      data: {
        data: (_socket: Socket<unknown>, chunk: Buffer) => {
          this.onData(chunk);
        },
        close: () => {
          this.onClose();
        },
        error: (_socket: Socket<unknown>, err: Error) => {
          this.onError(err);
        },
      },
    });
    this.socket = tlsSocket;
  }

  async closeGracefully(): Promise<void> {
    try {
      if (!this.closed && !this.signal?.aborted) {
        await this.writeRaw("QUIT\r\n");
        await this.readReply().catch(() => {});
      }
    } catch {
      // Best-effort QUIT
    } finally {
      this.destroy();
    }
  }

  destroy(): void {
    this.signal?.removeEventListener("abort", this.abortListener);
    if (this.pendingWaiter) {
      clearTimeout(this.pendingWaiter.timer);
      this.pendingWaiter = undefined;
    }
    if (!this.closed) {
      this.closed = true;
      try {
        this.socket.end();
      } catch {
        // Ignore close errors
      }
    }
  }
}

function parseEhloCapabilities(lines: string[]): {
  startTls: boolean;
  authMethods: Set<string>;
} {
  let startTls = false;
  const authMethods = new Set<string>();

  for (const line of lines.slice(1)) {
    const capability = line.replace(/^\d{3}[ -]/, "").trim();
    const upper = capability.toUpperCase();
    if (upper === "STARTTLS") {
      startTls = true;
    } else if (upper.startsWith("AUTH ") || upper.startsWith("AUTH=")) {
      const tokens = upper.slice(5).split(/\s+/);
      for (const token of tokens) {
        if (token) authMethods.add(token);
      }
    }
  }

  return { startTls, authMethods };
}

async function authenticate(
  session: SmtpSocketSession,
  authMethods: Set<string>,
  user: string,
  password: string,
): Promise<void> {
  if (authMethods.size === 0 || authMethods.has("PLAIN")) {
    const token = Buffer.from(`\0${user}\0${password}`, "utf8").toString("base64");
    await session.command(`AUTH PLAIN ${token}`, [235]);
    return;
  }

  if (authMethods.has("LOGIN")) {
    await session.command("AUTH LOGIN", [334]);
    await session.command(Buffer.from(user, "utf8").toString("base64"), [334]);
    await session.command(Buffer.from(password, "utf8").toString("base64"), [235]);
    return;
  }

  if (authMethods.has("CRAM-MD5")) {
    const challengeReply = await session.command("AUTH CRAM-MD5", [334]);
    const challengeB64 = challengeReply.raw.replace(/^334\s*/, "").trim();
    const challengeBytes = new Uint8Array(Buffer.from(challengeB64, "base64"));
    const digest = hmacMd5Hex(password, challengeBytes);
    const responseB64 = Buffer.from(`${user} ${digest}`, "utf8").toString("base64");
    await session.command(responseB64, [235]);
    return;
  }

  throw createSmtpError(
    `Server does not support PLAIN, LOGIN, or CRAM-MD5 auth (advertised: ${[...authMethods].join(", ")})`,
    "SMTP_AUTH_UNSUPPORTED",
    false,
  );
}

/** Sends a single MIME email over SMTP using pure Bun sockets. */
export async function sendSmtpMail(request: SmtpSendRequest): Promise<SmtpSendResult> {
  const { config, envelopeFrom, recipients, dotStuffedMessage } = request;
  if (recipients.length === 0) {
    throw createSmtpError("At least one recipient (to, cc, or bcc) is required", "INVALID_INPUT", false);
  }

  const ehloHost = config.clientHostName?.trim() || envelopeFrom.split("@")[1] || "localhost";
  const session = await SmtpSocketSession.connect(config);

  try {
    const greeting = await session.readReply();
    if (greeting.code !== 220) {
      throw createSmtpError(
        `Unexpected SMTP greeting (${greeting.code}): ${greeting.raw}`,
        greeting.code,
        isRetryableSmtpCode(greeting.code),
      );
    }

    let ehloReply: SmtpReply;
    try {
      ehloReply = await session.command(`EHLO ${ehloHost}`, [250]);
    } catch (err) {
      const code = (err as NodeErrorLike).code;
      if (code === 500 || code === 502) {
        ehloReply = await session.command(`HELO ${ehloHost}`, [250]);
      } else {
        throw err;
      }
    }

    let capabilities = parseEhloCapabilities(ehloReply.lines);

    if (!config.secure && !config.disableStartTls) {
      if (capabilities.startTls) {
        await session.command("STARTTLS", [220]);
        session.upgradeToTls(config.host, config.allowUnauthorizedCerts);
        ehloReply = await session.command(`EHLO ${ehloHost}`, [250]);
        capabilities = parseEhloCapabilities(ehloReply.lines);
      } else if (config.requireTls) {
        throw createSmtpError(
          "SMTP server does not advertise STARTTLS and requireTls is enabled",
          "TLS_REQUIRED",
          false,
        );
      }
    }

    if (config.user || config.password) {
      await authenticate(
        session,
        capabilities.authMethods,
        config.user ?? "",
        config.password ?? "",
      );
    }

    await session.command(`MAIL FROM:<${envelopeFrom}>`, [250]);

    const accepted: string[] = [];
    const rejected: SmtpRejectedRecipient[] = [];

    for (const recipient of recipients) {
      await session.writeRaw(`RCPT TO:<${recipient}>\r\n`);
      const rcptReply = await session.readReply();
      if (rcptReply.code === 250 || rcptReply.code === 251) {
        accepted.push(recipient);
      } else {
        rejected.push({ recipient, response: rcptReply.raw });
      }
    }

    if (accepted.length === 0) {
      const firstRejection = rejected[0];
      const firstCode = Number(firstRejection?.response.slice(0, 3)) || 550;
      throw createSmtpError(
        `All recipients were rejected: ${rejected.map((r) => `${r.recipient} (${r.response})`).join("; ")}`,
        firstCode,
        isRetryableSmtpCode(firstCode),
      );
    }

    await session.command("DATA", [354]);
    await session.writeRaw(dotStuffedMessage);
    const dataReply = await session.readReply();
    if (dataReply.code !== 250) {
      throw createSmtpError(
        `SMTP DATA failed (${dataReply.code}): ${dataReply.raw}`,
        dataReply.code,
        isRetryableSmtpCode(dataReply.code),
      );
    }

    await session.closeGracefully();
    return {
      accepted,
      rejected,
      response: dataReply.raw,
    };
  } catch (err) {
    session.destroy();
    throw wrapError(err);
  }
}
