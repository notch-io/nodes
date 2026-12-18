import { Client, type ConnectConfig, type SFTPWrapper } from "ssh2";
import type { NodeErrorLike } from "../../../notch-node.d.ts";

export interface SshConnectionConfig {
  host: string;
  port: number;
  username: string;
  authentication: "password" | "privateKey";
  password?: string;
  privateKey?: string;
  passphrase?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface SshExecOptions {
  command: string;
  cwd?: string;
  allowNonZeroExit: boolean;
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface SshExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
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

/** Creates a NodeError with explicit code and retryability. */
export function createSshError(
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

/** Creates a non-retryable validation NodeError for malformed SSH inputs. */
export function createInputError(message: string): NodeErrorLike {
  return createSshError(message, "INVALID_INPUT", false);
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
    msg.includes("timeout") ||
    msg.includes("connection closed") ||
    msg.includes("econnreset")
  );
}

function wrapSshError(err: unknown): NodeErrorLike {
  if (err instanceof Error && err.name === "NodeError") {
    return err as NodeErrorLike;
  }
  const sshErr = err as {
    message?: string;
    code?: string | number;
    level?: string;
  };
  const message = sshErr?.message ?? String(err);
  const code =
    sshErr?.code ??
    (sshErr?.level === "client-authentication" ? "AUTH_FAILED" : "SSH_ERROR");
  const retryable =
    sshErr?.level === "client-authentication"
      ? false
      : isRetryableNetworkError(err);
  return createSshError(message, code, retryable);
}

function normalizePrivateKey(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.includes("\\n") && !trimmed.includes("\n")
    ? trimmed.replace(/\\n/g, "\n")
    : trimmed;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Connects an ssh2 Client with timeout and AbortSignal support. */
export async function connectSsh(config: SshConnectionConfig): Promise<Client> {
  if (config.signal?.aborted) {
    throw createSshError(
      "SSH operation aborted before connect",
      "ABORT_ERR",
      false,
    );
  }

  const conn = new Client();

  return new Promise<Client>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      conn.removeListener("ready", onReady);
      conn.removeListener("error", onError);
      config.signal?.removeEventListener("abort", onAbort);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      conn.destroy();
      reject(wrapSshError(err));
    };

    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(conn);
    };

    const onError = (err: Error) => {
      fail(err);
    };

    const onAbort = () => {
      fail(createSshError("SSH connection aborted", "ABORT_ERR", false));
    };

    conn.once("ready", onReady);
    conn.once("error", onError);
    config.signal?.addEventListener("abort", onAbort, { once: true });

    const connectConfig: ConnectConfig = {
      host: config.host,
      port: config.port,
      username: config.username,
      readyTimeout: config.timeoutMs,
    };

    if (config.authentication === "privateKey") {
      connectConfig.privateKey = normalizePrivateKey(config.privateKey ?? "");
      if (config.passphrase) {
        connectConfig.passphrase = config.passphrase;
      }
    } else {
      connectConfig.password = config.password ?? "";
    }

    conn.connect(connectConfig);
  });
}

/** Executes a command over an active ssh2 Client with stdout/stderr caps and timeout. */
export async function execRemoteCommand(
  conn: Client,
  options: SshExecOptions,
): Promise<SshExecResult> {
  if (options.signal?.aborted) {
    throw createSshError(
      "SSH command aborted before execution",
      "ABORT_ERR",
      false,
    );
  }

  const fullCommand = options.cwd
    ? `cd ${shellQuote(options.cwd)} && ${options.command}`
    : options.command;

  return new Promise<SshExecResult>((resolve, reject) => {
    let settled = false;
    let totalBytes = 0;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const timer = setTimeout(() => {
      fail(
        createSshError(
          `SSH command timed out after ${options.timeoutMs}ms`,
          "ETIMEDOUT",
          true,
        ),
      );
    }, options.timeoutMs);

    const onAbort = () => {
      fail(createSshError("SSH command aborted", "ABORT_ERR", false));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(wrapSshError(err));
    };

    conn.exec(fullCommand, (err, stream) => {
      if (err) {
        fail(err);
        return;
      }

      const appendChunk = (target: Buffer[], chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buf.byteLength;
        if (totalBytes > options.maxBytes) {
          stream.close();
          fail(
            createSshError(
              `SSH output exceeded maxBytes (${options.maxBytes})`,
              "MAX_BYTES_EXCEEDED",
              false,
            ),
          );
          return;
        }
        target.push(buf);
      };

      stream.on("data", (chunk: Buffer) => appendChunk(stdoutChunks, chunk));
      stream.stderr.on("data", (chunk: Buffer) =>
        appendChunk(stderrChunks, chunk),
      );
      stream.on("error", (streamErr: Error) => fail(streamErr));

      stream.on("close", (code: number | null, signalName: string | null) => {
        if (settled) return;
        settled = true;
        cleanup();

        const stdout = Buffer.concat(stdoutChunks).toString("utf8");
        const stderr = Buffer.concat(stderrChunks).toString("utf8");

        if (code !== null && code !== 0 && !options.allowNonZeroExit) {
          reject(
            createSshError(
              `Remote command exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`,
              "NON_ZERO_EXIT",
              false,
            ),
          );
          return;
        }

        resolve({
          stdout,
          stderr,
          exitCode: code ?? null,
          signal: signalName ?? null,
        });
      });
    });
  });
}

function openSftp(conn: Client): Promise<SFTPWrapper> {
  return new Promise<SFTPWrapper>((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) {
        reject(wrapSshError(err));
        return;
      }
      resolve(sftp);
    });
  });
}

/** Downloads a remote file over SFTP into memory, enforcing maxBytes and timeout. */
export async function downloadSftpFile(
  conn: Client,
  remotePath: string,
  maxBytes: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw createSshError(
      "SFTP download aborted before start",
      "ABORT_ERR",
      false,
    );
  }

  const sftp = await openSftp(conn);

  return new Promise<Uint8Array>((resolve, reject) => {
    let settled = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    const readStream = sftp.createReadStream(remotePath);

    const timer = setTimeout(() => {
      fail(
        createSshError(
          `SFTP download timed out after ${timeoutMs}ms`,
          "ETIMEDOUT",
          true,
        ),
      );
    }, timeoutMs);

    const onAbort = () => {
      fail(createSshError("SFTP download aborted", "ABORT_ERR", false));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sftp.end();
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      readStream.destroy();
      cleanup();
      reject(wrapSshError(err));
    };

    readStream.on("data", (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.byteLength;
      if (totalBytes > maxBytes) {
        fail(
          createSshError(
            `Downloaded file exceeded maxBytes (${maxBytes})`,
            "MAX_BYTES_EXCEEDED",
            false,
          ),
        );
        return;
      }
      chunks.push(buf);
    });

    readStream.on("error", (err: Error) => fail(err));
    readStream.on("close", () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(new Uint8Array(Buffer.concat(chunks)));
    });
  });
}

/** Uploads an in-memory byte buffer to a remote path over SFTP. */
export async function uploadSftpFile(
  conn: Client,
  remotePath: string,
  bytes: Uint8Array,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    throw createSshError(
      "SFTP upload aborted before start",
      "ABORT_ERR",
      false,
    );
  }

  const sftp = await openSftp(conn);

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const writeStream = sftp.createWriteStream(remotePath);

    const timer = setTimeout(() => {
      fail(
        createSshError(
          `SFTP upload timed out after ${timeoutMs}ms`,
          "ETIMEDOUT",
          true,
        ),
      );
    }, timeoutMs);

    const onAbort = () => {
      fail(createSshError("SFTP upload aborted", "ABORT_ERR", false));
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sftp.end();
    };

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      writeStream.destroy();
      cleanup();
      reject(wrapSshError(err));
    };

    writeStream.on("error", (err: Error) => fail(err));
    writeStream.on("close", () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    });

    writeStream.end(Buffer.from(bytes));
  });
}
