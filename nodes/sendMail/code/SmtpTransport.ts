import { createTransport } from "nodemailer";
import type Mail from "nodemailer/lib/mailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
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

export interface SmtpRejectedRecipient {
  recipient: string;
  response: string;
}

export interface SmtpSendResult {
  messageId: string;
  accepted: string[];
  rejected: SmtpRejectedRecipient[];
  response: string;
}

interface NodemailerRejectedError {
  recipient?: string;
  response?: string;
  responseCode?: number;
  message?: string;
}

const retryableNetworkCodes = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EAI_AGAIN",
]);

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

function isRetryableNetworkError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { code?: string }).code ?? "";
  if (retryableNetworkCodes.has(code)) {
    return true;
  }
  const msg = err.message.toLowerCase();
  return (
    msg.includes("timed out") ||
    msg.includes("connection closed") ||
    msg.includes("eof")
  );
}

function wrapSmtpError(err: unknown): NodeErrorLike {
  if (err instanceof Error && err.name === "NodeError") {
    return err as NodeErrorLike;
  }

  const smtpErr = err as {
    message?: string;
    code?: string | number;
    responseCode?: number;
  };
  const message = smtpErr?.message ?? String(err);
  const responseCode = smtpErr?.responseCode;
  const code = responseCode ?? smtpErr?.code ?? "SMTP_ERROR";

  const isTransientSmtp =
    typeof responseCode === "number" &&
    responseCode >= 400 &&
    responseCode < 500;
  const retryable = isTransientSmtp || isRetryableNetworkError(err);

  return createSmtpError(message, code, retryable);
}

function extractAddressString(entry: string | Mail.Address): string {
  return typeof entry === "string" ? entry : (entry.address ?? "");
}

/** Sends an email via nodemailer SMTP transport with AbortSignal and retry classification. */
export async function sendSmtpMail(
  config: SmtpConnectionConfig,
  mailOptions: Mail.Options,
): Promise<SmtpSendResult> {
  if (config.signal?.aborted) {
    throw createSmtpError(
      "SMTP operation aborted before connect",
      "ABORT_ERR",
      false,
    );
  }

  const transportOptions: SMTPTransport.Options = {
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: config.requireTls,
    connectionTimeout: config.timeoutMs,
    greetingTimeout: config.timeoutMs,
    socketTimeout: config.timeoutMs,
  };

  if (!config.secure) {
    transportOptions.ignoreTLS = config.disableStartTls;
  }

  if (config.clientHostName) {
    transportOptions.name = config.clientHostName;
  }

  if (config.user || config.password) {
    transportOptions.auth = {
      user: config.user ?? "",
      pass: config.password ?? "",
    };
  }

  if (config.allowUnauthorizedCerts) {
    transportOptions.tls = {
      rejectUnauthorized: false,
    };
  }

  const transporter = createTransport(transportOptions, {
    disableFileAccess: true,
    disableUrlAccess: true,
  });

  let onAbort: (() => void) | undefined;

  try {
    const sendPromise = transporter.sendMail(mailOptions);

    const info = await (config.signal
      ? Promise.race([
          sendPromise,
          new Promise<never>((_resolve, reject) => {
            onAbort = () => {
              transporter.close();
              reject(
                createSmtpError("SMTP operation aborted", "ABORT_ERR", false),
              );
            };
            config.signal?.addEventListener("abort", onAbort, { once: true });
          }),
        ])
      : sendPromise);

    const rejectedErrors =
      (info as unknown as { rejectedErrors?: NodemailerRejectedError[] })
        .rejectedErrors ?? [];

    const accepted = info.accepted.map(extractAddressString);
    const rejected: SmtpRejectedRecipient[] = info.rejected.map(
      (entry, idx) => {
        const recipient = extractAddressString(entry);
        const matched =
          rejectedErrors.find((err) => err.recipient === recipient) ??
          rejectedErrors[idx];
        return {
          recipient,
          response:
            matched?.response ?? matched?.message ?? "Recipient rejected",
        };
      },
    );

    return {
      messageId: info.messageId,
      accepted,
      rejected,
      response: info.response,
    };
  } catch (err) {
    throw wrapSmtpError(err);
  } finally {
    if (onAbort && config.signal) {
      config.signal.removeEventListener("abort", onAbort);
    }
    transporter.close();
  }
}
