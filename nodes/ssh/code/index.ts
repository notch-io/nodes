import { posix } from "node:path";
import type { Item, Node } from "../../../notch-node.d.ts";
import {
  connectSsh,
  createInputError,
  downloadSftpFile,
  execRemoteCommand,
  uploadSftpFile,
} from "./SshClient";

export {
  connectSsh,
  downloadSftpFile,
  execRemoteCommand,
  uploadSftpFile,
  type SshConnectionConfig,
  type SshExecOptions,
  type SshExecResult,
} from "./SshClient";

const sshNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, index): Promise<Item> => {
      const host = (await ctx.param<string>("host", index))?.trim();
      if (!host) {
        throw createInputError("SSH host is required");
      }

      const username = (await ctx.param<string>("username", index))?.trim();
      if (!username) {
        throw createInputError("SSH username is required");
      }

      const port = (await ctx.param<number>("port", index)) ?? 22;
      const authRaw =
        (await ctx.param<string>("authentication", index)) ?? "password";
      const authentication =
        authRaw === "privateKey"
          ? ("privateKey" as const)
          : ("password" as const);
      const password = await ctx.param<string>("password", index);
      const privateKey = await ctx.param<string>("privateKey", index);
      const passphrase = await ctx.param<string>("passphrase", index);
      const timeoutMs = (await ctx.param<number>("timeoutMs", index)) ?? 30000;

      if (authentication === "privateKey" && !privateKey?.trim()) {
        throw createInputError(
          "SSH privateKey is required for privateKey authentication",
        );
      }

      const operation = (await ctx.param<string>("operation", index)) ?? "exec";
      const maxBytes =
        (await ctx.param<number>("maxBytes", index)) ?? 10 * 1024 * 1024;

      const conn = await connectSsh({
        host,
        port,
        username,
        authentication,
        password: password ?? undefined,
        privateKey: privateKey ?? undefined,
        passphrase: passphrase ?? undefined,
        timeoutMs,
        signal: ctx.signal,
      });

      try {
        if (operation === "exec") {
          const command = (await ctx.param<string>("command", index))?.trim();
          if (!command) {
            throw createInputError(
              "SSH command is required for exec operation",
            );
          }
          const cwd =
            (await ctx.param<string>("cwd", index))?.trim() || undefined;
          const allowNonZeroExit =
            (await ctx.param<boolean>("allowNonZeroExit", index)) ?? false;

          const result = await execRemoteCommand(conn, {
            command,
            cwd,
            allowNonZeroExit,
            maxBytes,
            timeoutMs,
            signal: ctx.signal,
          });

          return {
            json: {
              stdout: result.stdout,
              stderr: result.stderr,
              exitCode: result.exitCode,
              signal: result.signal,
            },
            from: [{ input: "main", index }],
          };
        }

        const remotePath = (
          await ctx.param<string>("remotePath", index)
        )?.trim();
        if (!remotePath) {
          throw createInputError(
            `remotePath is required for ${operation} operation`,
          );
        }

        const binaryProperty =
          (await ctx.param<string>("binaryProperty", index))?.trim() || "data";

        if (operation === "download") {
          const bytes = await downloadSftpFile(
            conn,
            remotePath,
            maxBytes,
            timeoutMs,
            ctx.signal,
          );
          const fileNameOverride = (
            await ctx.param<string>("fileName", index)
          )?.trim();
          const resolvedName =
            fileNameOverride || posix.basename(remotePath) || "download";
          const binRef = await ctx.binary.create(
            bytes,
            "application/octet-stream",
            resolvedName,
          );

          return {
            json: {
              ...item.json,
              remotePath,
              fileName: resolvedName,
              bytes: bytes.byteLength,
            },
            binary: {
              ...(item.binary ?? {}),
              [binaryProperty]: binRef,
            },
            from: [{ input: "main", index }],
          };
        }

        if (operation === "upload") {
          const binaryRef = item.binary?.[binaryProperty];
          if (!binaryRef) {
            throw createInputError(
              `Binary property "${binaryProperty}" not found on input item`,
            );
          }
          const bytes = await ctx.binary.read(binaryRef);
          await uploadSftpFile(conn, remotePath, bytes, timeoutMs, ctx.signal);

          return {
            json: {
              success: true,
              remotePath,
              bytes: bytes.byteLength,
            },
            from: [{ input: "main", index }],
          };
        }

        throw createInputError(`Unsupported SSH operation: ${operation}`);
      } finally {
        conn.end();
      }
    });
  },
};

export default sshNode;
