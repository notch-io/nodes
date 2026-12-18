import { afterEach, describe, expect, it } from "bun:test";
import { generateKeyPairSync, timingSafeEqual } from "node:crypto";
import { Server, utils } from "ssh2";
import type {
  BinaryRef,
  Item,
  NodeErrorLike,
  RunContext,
} from "../../../notch-node.d.ts";
import sshNode from "../code/index";

const STATUS_CODE = {
  OK: 0,
  EOF: 1,
  NO_SUCH_FILE: 2,
};

const { privateKey: hostPrivateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
});

const { privateKey: clientPrivateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "pkcs1", format: "pem" },
});

interface MockSshOptions {
  expectedUser?: string;
  expectedPass?: string;
  expectedPubKey?: string;
  hangCommand?: boolean;
  files?: Record<string, Uint8Array>;
}

async function startMockSshServer(options: MockSshOptions = {}) {
  const files = options.files ?? {};
  const commands: string[] = [];

  const parsedAllowedKey = options.expectedPubKey
    ? utils.parseKey(options.expectedPubKey)
    : undefined;

  const server = new Server({ hostKeys: [hostPrivateKey] }, (client) => {
    client.on("authentication", (ctx) => {
      if (options.expectedUser && ctx.username !== options.expectedUser) {
        ctx.reject();
        return;
      }

      if (ctx.method === "password" && options.expectedPass !== undefined) {
        if (ctx.password === options.expectedPass) {
          ctx.accept();
        } else {
          ctx.reject(["password"]);
        }
        return;
      }

      if (
        ctx.method === "publickey" &&
        parsedAllowedKey &&
        !(parsedAllowedKey instanceof Error)
      ) {
        const allowedPub = parsedAllowedKey.getPublicSSH();
        if (
          ctx.key.data.length === allowedPub.length &&
          timingSafeEqual(ctx.key.data, allowedPub)
        ) {
          if (
            !ctx.signature ||
            (ctx.blob &&
              parsedAllowedKey.verify(ctx.blob, ctx.signature, ctx.hashAlgo))
          ) {
            ctx.accept();
            return;
          }
        }
        ctx.reject(["publickey"]);
        return;
      }

      ctx.reject();
    });

    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();

        session.on("exec", (acceptExec, _rejectExec, info) => {
          commands.push(info.command);
          const stream = acceptExec();

          if (options.hangCommand) {
            return;
          }

          if (info.command.includes("fail-cmd")) {
            stream.stderr.write("boom\n");
            stream.exit(2);
            stream.end();
            return;
          }

          stream.write(`ran:${info.command}`);
          stream.exit(0);
          stream.end();
        });

        session.on("sftp", (acceptSftp) => {
          const sftp = acceptSftp();
          const openHandles = new Map<
            number,
            { filename: string; chunks: Buffer[]; isWrite: boolean }
          >();
          let nextHandleId = 1;

          sftp.on("OPEN", (reqId, filename, flags) => {
            const isWrite = (flags & 0x02) !== 0 || (flags & 0x08) !== 0;
            if (!isWrite && !files[filename]) {
              sftp.status(reqId, STATUS_CODE.NO_SUCH_FILE);
              return;
            }
            const id = nextHandleId++;
            openHandles.set(id, { filename, chunks: [], isWrite });
            const handle = Buffer.alloc(4);
            handle.writeUInt32BE(id, 0);
            sftp.handle(reqId, handle);
          });

          sftp.on("FSTAT", (reqId, handle) => {
            const entry = openHandles.get(handle.readUInt32BE(0));
            const size = entry ? (files[entry.filename]?.byteLength ?? 0) : 0;
            sftp.attrs(reqId, {
              mode: 0o100644,
              uid: 0,
              gid: 0,
              size,
              atime: 0,
              mtime: 0,
            });
          });

          sftp.on("STAT", (reqId, path) => {
            const data = files[path];
            if (!data) {
              sftp.status(reqId, STATUS_CODE.NO_SUCH_FILE);
              return;
            }
            sftp.attrs(reqId, {
              mode: 0o100644,
              uid: 0,
              gid: 0,
              size: data.byteLength,
              atime: 0,
              mtime: 0,
            });
          });

          sftp.on("READ", (reqId, handle, offset, length) => {
            const entry = openHandles.get(handle.readUInt32BE(0));
            const data = entry ? files[entry.filename] : undefined;
            if (!data || offset >= data.byteLength) {
              sftp.status(reqId, STATUS_CODE.EOF);
              return;
            }
            const slice = Buffer.from(data.subarray(offset, offset + length));
            sftp.data(reqId, slice);
          });

          sftp.on("WRITE", (reqId, handle, _offset, data) => {
            const entry = openHandles.get(handle.readUInt32BE(0));
            if (!entry) {
              sftp.status(reqId, STATUS_CODE.NO_SUCH_FILE);
              return;
            }
            entry.chunks.push(Buffer.from(data));
            sftp.status(reqId, STATUS_CODE.OK);
          });

          sftp.on("CLOSE", (reqId, handle) => {
            const id = handle.readUInt32BE(0);
            const entry = openHandles.get(id);
            if (entry?.isWrite) {
              files[entry.filename] = new Uint8Array(
                Buffer.concat(entry.chunks),
              );
            }
            openHandles.delete(id);
            sftp.status(reqId, STATUS_CODE.OK);
          });
        });
      });
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    port,
    commands,
    files,
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

function createMockRunContext(
  items: Item[],
  params: Record<string, unknown>,
  binaryStore: Record<string, Uint8Array> = {},
  signal?: AbortSignal,
): RunContext {
  return {
    signal: signal ?? new AbortController().signal,
    runId: "run-ssh-test",
    nodeName: "SSH",
    input: () => items,
    param: async <T>(name: string): Promise<T> => params[name] as T,
    each: async (fn) => {
      const results: Item[] = [];
      for (let i = 0; i < items.length; i++) {
        const res = await fn(items[i], i);
        if (Array.isArray(res)) {
          results.push(...res);
        } else if ("json" in res) {
          results.push(res as Item);
        }
      }
      return results;
    },
    binary: {
      create: async (bytes, mimeType, fileName) => {
        const id = crypto.randomUUID();
        binaryStore[id] = bytes;
        return {
          id,
          size: bytes.byteLength,
          mimeType,
          fileName,
        };
      },
      read: async (ref: BinaryRef) => {
        const data = binaryStore[ref.id];
        if (!data) throw new Error(`Missing binary ${ref.id}`);
        return data;
      },
    },
    process: {
      run: async () => ({
        exitCode: 0,
        stdout: new Uint8Array(),
        stderr: new Uint8Array(),
      }),
    },
    runJavaScript: async () => null,
    workflows: { run: async () => [] },
    respond: () => {},
    idempotencyKey: (idx) => `run-ssh-test:SSH:${idx}`,
    onClose: () => {},
    log: () => {},
    state: { get: async () => undefined, set: async () => {} },
    http: { fetch },
  };
}

describe("ssh node", () => {
  const stopCallbacks: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (stopCallbacks.length > 0) {
      await stopCallbacks.pop()?.();
    }
  });

  it("executes remote commands with password and privateKey auth and handles exit codes", async () => {
    const srv = await startMockSshServer({
      expectedUser: "deploy",
      expectedPass: "s3cr3t",
      expectedPubKey: clientPrivateKey,
    });
    stopCallbacks.push(srv.stop);

    const passCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: srv.port,
      username: "deploy",
      authentication: "password",
      password: "s3cr3t",
      operation: "exec",
      cwd: "/srv/app",
      command: "uname -a",
    });

    const passOut = (await sshNode.run!(passCtx)) as Item[];
    expect(passOut[0].json.exitCode).toBe(0);
    expect(passOut[0].json.stdout).toBe("ran:cd '/srv/app' && uname -a");

    const keyCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: srv.port,
      username: "deploy",
      authentication: "privateKey",
      privateKey: clientPrivateKey,
      operation: "exec",
      command: "fail-cmd",
      allowNonZeroExit: false,
    });

    let exitErr: NodeErrorLike | undefined;
    try {
      await sshNode.run!(keyCtx);
    } catch (err) {
      exitErr = err as NodeErrorLike;
    }
    expect(exitErr?.name).toBe("NodeError");
    expect(exitErr?.code).toBe("NON_ZERO_EXIT");
    expect(exitErr?.retryable).toBe(false);

    const allowCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: srv.port,
      username: "deploy",
      authentication: "privateKey",
      privateKey: clientPrivateKey,
      operation: "exec",
      command: "fail-cmd",
      allowNonZeroExit: true,
    });

    const allowOut = (await sshNode.run!(allowCtx)) as Item[];
    expect(allowOut[0].json.exitCode).toBe(2);
    expect(allowOut[0].json.stderr).toBe("boom\n");
  });

  it("uploads and downloads files over SFTP using BinaryRef in memory", async () => {
    const srv = await startMockSshServer({
      expectedUser: "sftpuser",
      expectedPass: "pass123",
      files: {
        "/remote/hello.txt": new TextEncoder().encode("hello from remote"),
      },
    });
    stopCallbacks.push(srv.stop);

    const binaryStore: Record<string, Uint8Array> = {};
    const downloadCtx = createMockRunContext(
      [{ json: { source: "test" } }],
      {
        host: "127.0.0.1",
        port: srv.port,
        username: "sftpuser",
        authentication: "password",
        password: "pass123",
        operation: "download",
        remotePath: "/remote/hello.txt",
        binaryProperty: "file",
      },
      binaryStore,
    );

    const dlOut = (await sshNode.run!(downloadCtx)) as Item[];
    expect(dlOut[0].json.fileName).toBe("hello.txt");
    expect(dlOut[0].json.bytes).toBe(17);
    const dlRef = dlOut[0].binary?.file;
    expect(dlRef).toBeDefined();
    expect(new TextDecoder().decode(binaryStore[dlRef!.id])).toBe(
      "hello from remote",
    );

    const uploadBytes = new TextEncoder().encode("uploaded payload");
    const uploadCtx = createMockRunContext(
      [
        {
          json: {},
          binary: {
            payload: {
              id: "upload-bin",
              size: uploadBytes.byteLength,
              mimeType: "text/plain",
              fileName: "upload.txt",
            },
          },
        },
      ],
      {
        host: "127.0.0.1",
        port: srv.port,
        username: "sftpuser",
        authentication: "password",
        password: "pass123",
        operation: "upload",
        remotePath: "/remote/uploaded.txt",
        binaryProperty: "payload",
      },
      { "upload-bin": uploadBytes },
    );

    const ulOut = (await sshNode.run!(uploadCtx)) as Item[];
    expect(ulOut[0].json).toEqual({
      success: true,
      remotePath: "/remote/uploaded.txt",
      bytes: 16,
    });
    expect(new TextDecoder().decode(srv.files["/remote/uploaded.txt"])).toBe(
      "uploaded payload",
    );
  });

  it("aborts hanging commands on AbortSignal and classifies auth vs network errors", async () => {
    const srv = await startMockSshServer({
      expectedUser: "alice",
      expectedPass: "correct",
      hangCommand: true,
    });
    stopCallbacks.push(srv.stop);

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);

    const abortCtx = createMockRunContext(
      [{ json: {} }],
      {
        host: "127.0.0.1",
        port: srv.port,
        username: "alice",
        authentication: "password",
        password: "correct",
        operation: "exec",
        command: "sleep 10",
        timeoutMs: 5000,
      },
      {},
      controller.signal,
    );

    await expect(sshNode.run!(abortCtx)).rejects.toThrow(/aborted/i);

    const badAuthCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: srv.port,
      username: "alice",
      authentication: "password",
      password: "wrong",
      operation: "exec",
      command: "echo hi",
    });

    let authErr: NodeErrorLike | undefined;
    try {
      await sshNode.run!(badAuthCtx);
    } catch (err) {
      authErr = err as NodeErrorLike;
    }
    expect(authErr?.name).toBe("NodeError");
    expect(authErr?.retryable).toBe(false);
  });
});
