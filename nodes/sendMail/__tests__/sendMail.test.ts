import { afterEach, describe, expect, it } from "bun:test";
import type { Socket } from "bun";
import type {
  BinaryRef,
  Item,
  NodeErrorLike,
  RunContext,
} from "../../../notch-node.d.ts";
import sendMailNode, {
  assertNoHeaderInjection,
  parseAddress,
  parseAddressList,
} from "../code/index";

interface MockSmtpOptions {
  authMode?: "PLAIN" | "LOGIN" | "CRAM-MD5" | "NONE";
  expectedUser?: string;
  expectedPass?: string;
  rejectRecipient?: string;
  failDataCode?: number;
  hangAfterData?: boolean;
  advertiseStartTls?: boolean;
}

interface CapturedSmtpSession {
  ehlo: string[];
  authCommands: string[];
  mailFrom: string;
  rcptTo: string[];
  data: string;
}

function startMockSmtpServer(options: MockSmtpOptions = {}) {
  const authMode = options.authMode ?? "PLAIN";
  const sessions: CapturedSmtpSession[] = [];
  const decoder = new TextDecoder();

  const server = Bun.listen<{
    buffer: string;
    inData: boolean;
    authStep: number;
    captured: CapturedSmtpSession;
  }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      open(
        socket: Socket<{
          buffer: string;
          inData: boolean;
          authStep: number;
          captured: CapturedSmtpSession;
        }>,
      ) {
        const captured: CapturedSmtpSession = {
          ehlo: [],
          authCommands: [],
          mailFrom: "",
          rcptTo: [],
          data: "",
        };
        sessions.push(captured);
        socket.data = { buffer: "", inData: false, authStep: 0, captured };
        socket.write("220 mock.smtp.local ESMTP Ready\r\n");
      },
      data(socket, chunk) {
        const state = socket.data;
        state.buffer += decoder.decode(chunk, { stream: true });

        while (true) {
          if (state.inData) {
            const endIdx = state.buffer.indexOf("\r\n.\r\n");
            if (endIdx === -1) break;
            state.captured.data = state.buffer.slice(0, endIdx);
            state.buffer = state.buffer.slice(endIdx + 5);
            state.inData = false;
            if (options.hangAfterData) {
              return;
            }
            if (options.failDataCode) {
              socket.write(
                `${options.failDataCode} Temporary/Permanent data failure\r\n`,
              );
            } else {
              socket.write("250 2.0.0 Ok: queued as MOCK123\r\n");
            }
            continue;
          }

          const lineEnd = state.buffer.indexOf("\r\n");
          if (lineEnd === -1) break;
          const line = state.buffer.slice(0, lineEnd);
          state.buffer = state.buffer.slice(lineEnd + 2);

          if (state.authStep === 1) {
            state.captured.authCommands.push(line);
            state.authStep = 2;
            socket.write("334 UGFzc3dvcmQ6\r\n");
            continue;
          }
          if (state.authStep === 2) {
            state.captured.authCommands.push(line);
            state.authStep = 0;
            const pass = Buffer.from(line, "base64").toString("utf8");
            if (options.expectedPass && pass !== options.expectedPass) {
              socket.write("535 5.7.8 Authentication credentials invalid\r\n");
            } else {
              socket.write("235 2.7.0 Authentication successful\r\n");
            }
            continue;
          }
          if (state.authStep === 3) {
            state.captured.authCommands.push(line);
            state.authStep = 0;
            const decoded = Buffer.from(line, "base64").toString("utf8");
            const [user] = decoded.split(" ");
            if (options.expectedUser && user !== options.expectedUser) {
              socket.write("535 5.7.8 Authentication credentials invalid\r\n");
            } else {
              socket.write("235 2.7.0 Authentication successful\r\n");
            }
            continue;
          }

          const upper = line.toUpperCase();
          if (upper.startsWith("EHLO ")) {
            state.captured.ehlo.push(line.slice(5));
            const caps = ["250-mock.smtp.local"];
            if (options.advertiseStartTls) {
              caps.push("250-STARTTLS");
            }
            if (authMode !== "NONE") {
              caps.push(`250 AUTH ${authMode}`);
            } else {
              caps.push("250 SIZE 10485760");
            }
            socket.write(`${caps.join("\r\n")}\r\n`);
          } else if (upper.startsWith("AUTH PLAIN ")) {
            state.captured.authCommands.push(line);
            const creds = Buffer.from(line.slice(11), "base64").toString(
              "utf8",
            );
            const [, user, pass] = creds.split("\0");
            if (
              (options.expectedUser && user !== options.expectedUser) ||
              (options.expectedPass && pass !== options.expectedPass)
            ) {
              socket.write("535 5.7.8 Authentication credentials invalid\r\n");
            } else {
              socket.write("235 2.7.0 Authentication successful\r\n");
            }
          } else if (upper === "AUTH LOGIN") {
            state.captured.authCommands.push(line);
            state.authStep = 1;
            socket.write("334 VXNlcm5hbWU6\r\n");
          } else if (upper === "AUTH CRAM-MD5") {
            state.captured.authCommands.push(line);
            state.authStep = 3;
            const challenge = Buffer.from(
              "<1234.5678@mock.smtp.local>",
              "utf8",
            ).toString("base64");
            socket.write(`334 ${challenge}\r\n`);
          } else if (upper.startsWith("MAIL FROM:")) {
            state.captured.mailFrom = line.slice(10);
            socket.write("250 2.1.0 Ok\r\n");
          } else if (upper.startsWith("RCPT TO:")) {
            const addr = line.slice(8).replace(/^<|>$/g, "");
            state.captured.rcptTo.push(addr);
            if (options.rejectRecipient && addr === options.rejectRecipient) {
              socket.write("550 5.1.1 User unknown\r\n");
            } else {
              socket.write("250 2.1.5 Ok\r\n");
            }
          } else if (upper === "DATA") {
            state.inData = true;
            socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
          } else if (upper === "QUIT") {
            socket.write("221 2.0.0 Bye\r\n");
            socket.end();
          } else {
            socket.write("500 Unrecognized command\r\n");
          }
        }
      },
    },
  });

  return {
    port: server.port,
    sessions,
    stop: () => server.stop(true),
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
    runId: "run-test",
    nodeName: "SendMail",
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
      create: async (bytes, mimeType, fileName) => ({
        id: crypto.randomUUID(),
        size: bytes.byteLength,
        mimeType,
        fileName,
      }),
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
    idempotencyKey: (idx) => `run-test:SendMail:${idx}`,
    onClose: () => {},
    log: () => {},
    state: { get: async () => undefined, set: async () => {} },
    http: { fetch },
  };
}

describe("sendMail node", () => {
  const activeServers: Array<() => void> = [];

  afterEach(() => {
    while (activeServers.length > 0) {
      activeServers.pop()?.();
    }
  });

  it("parses quoted display names and multiple addresses", () => {
    const parsed = parseAddress('"Doe, Jane" <jane@example.com>');
    expect(parsed).toEqual({ name: "Doe, Jane", address: "jane@example.com" });

    const list = parseAddressList(
      '"Doe, Jane" <jane@example.com>, bob@example.com',
    );
    expect(list).toEqual([
      { name: "Doe, Jane", address: "jane@example.com" },
      { address: "bob@example.com" },
    ]);
  });

  it("rejects header injection and encodes non-ASCII subjects", async () => {
    expect(() =>
      parseAddress("evil@example.com\r\nBcc: hack@evil.com"),
    ).toThrow(/CR\/LF/);
    expect(() =>
      assertNoHeaderInjection("Sub\nBcc: hack@evil.com", "subject"),
    ).toThrow(/CR\/LF/);

    const srv = startMockSmtpServer({ authMode: "NONE" });
    activeServers.push(srv.stop);

    const ctx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: srv.port,
      secure: false,
      disableStartTls: true,
      from: "Alex <alex@example.com>",
      to: "user@example.com",
      subject: "Hello 🚀",
      format: "text",
      text: "Line 1\n.DotLine",
    });

    const output = (await sendMailNode.run!(ctx)) as Item[];
    expect(output[0].json.accepted).toEqual(["user@example.com"]);
    expect(srv.sessions[0].data).toContain("Subject: =?UTF-8?");
    expect(srv.sessions[0].data).toContain("..DotLine");
  });

  it("sends plain text email with AUTH PLAIN and omits BCC from MIME headers", async () => {
    const srv = startMockSmtpServer({
      authMode: "PLAIN",
      expectedUser: "alice",
      expectedPass: "secret",
    });
    activeServers.push(srv.stop);

    const ctx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: srv.port,
      secure: false,
      disableStartTls: true,
      user: "alice",
      password: "secret",
      from: "Alice <alice@example.com>",
      to: ["bob@example.com"],
      cc: "carol@example.com",
      bcc: "hidden@example.com",
      subject: "Test Subject",
      format: "text",
      text: "Hello Bob!",
      headers: { "X-Custom": "notch-test" },
    });

    const output = (await sendMailNode.run!(ctx)) as Item[];
    expect(output).toHaveLength(1);
    expect(output[0].json.accepted).toEqual([
      "bob@example.com",
      "carol@example.com",
      "hidden@example.com",
    ]);
    expect(output[0].json.rejected).toEqual([]);
    expect(String(output[0].json.messageId)).toMatch(/^<.+@example\.com>$/);

    const session = srv.sessions[0];
    expect(session.mailFrom).toBe("<alice@example.com>");
    expect(session.rcptTo).toEqual([
      "bob@example.com",
      "carol@example.com",
      "hidden@example.com",
    ]);
    expect(session.data).toContain("X-Custom: notch-test");
    expect(session.data).not.toContain("hidden@example.com");
    expect(session.data).not.toContain("Bcc:");
  });

  it("sends both HTML/text with file and inline cid attachments", async () => {
    const srv = startMockSmtpServer({ authMode: "NONE" });
    activeServers.push(srv.stop);

    const pdfBytes = new TextEncoder().encode("PDF-DATA");
    const pngBytes = new TextEncoder().encode("PNG-DATA");

    const ctx = createMockRunContext(
      [
        {
          json: {},
          binary: {
            report: {
              id: "bin-pdf",
              size: pdfBytes.byteLength,
              mimeType: "application/pdf",
              fileName: "report.pdf",
            },
            logo: {
              id: "bin-png",
              size: pngBytes.byteLength,
              mimeType: "image/png",
              fileName: "logo.png",
            },
          },
        },
      ],
      {
        host: "127.0.0.1",
        port: srv.port,
        secure: false,
        disableStartTls: true,
        from: "sender@example.com",
        to: "recipient@example.com",
        subject: "Monthly Report",
        format: "both",
        text: "See attached report.",
        html: '<p>See attached <img src="cid:logo"></p>',
        attachments: ["report"],
        inlineAttachments: ["logo"],
      },
      { "bin-pdf": pdfBytes, "bin-png": pngBytes },
    );

    const output = (await sendMailNode.run!(ctx)) as Item[];
    expect(output[0].json.accepted).toEqual(["recipient@example.com"]);

    const raw = srv.sessions[0].data;
    expect(raw).toContain("multipart/mixed");
    expect(raw).toContain("multipart/related");
    expect(raw).toContain("multipart/alternative");
    expect(raw).toContain("Content-ID: <logo>");
    expect(raw).toMatch(/filename="?report\.pdf"?/);
  });

  it("supports AUTH LOGIN and AUTH CRAM-MD5", async () => {
    for (const authMode of ["LOGIN", "CRAM-MD5"] as const) {
      const srv = startMockSmtpServer({
        authMode,
        expectedUser: "user1",
        expectedPass: "pass1",
      });
      activeServers.push(srv.stop);

      const ctx = createMockRunContext([{ json: {} }], {
        host: "127.0.0.1",
        port: srv.port,
        secure: false,
        disableStartTls: true,
        user: "user1",
        password: "pass1",
        from: "user1@example.com",
        to: "dest@example.com",
        subject: `Auth ${authMode}`,
        format: "text",
        text: "ok",
      });

      const out = (await sendMailNode.run!(ctx)) as Item[];
      expect(out[0].json.accepted).toEqual(["dest@example.com"]);
      expect(srv.sessions[0].authCommands[0]).toContain(`AUTH ${authMode}`);
    }
  });

  it("reports partial recipient rejection and classifies 4xx vs 5xx errors", async () => {
    const partialSrv = startMockSmtpServer({
      authMode: "NONE",
      rejectRecipient: "bad@example.com",
    });
    activeServers.push(partialSrv.stop);

    const partialCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: partialSrv.port,
      secure: false,
      disableStartTls: true,
      from: "sender@example.com",
      to: ["good@example.com", "bad@example.com"],
      subject: "Partial",
      format: "text",
      text: "hi",
    });

    const partialOut = (await sendMailNode.run!(partialCtx)) as Item[];
    expect(partialOut[0].json.accepted).toEqual(["good@example.com"]);
    expect(partialOut[0].json.rejected).toEqual([
      { recipient: "bad@example.com", response: "550 5.1.1 User unknown" },
    ]);

    const transientSrv = startMockSmtpServer({
      authMode: "NONE",
      failDataCode: 451,
    });
    activeServers.push(transientSrv.stop);

    const transientCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: transientSrv.port,
      secure: false,
      disableStartTls: true,
      from: "sender@example.com",
      to: "dest@example.com",
      subject: "Transient",
      format: "text",
      text: "hi",
    });

    let caughtTransient: NodeErrorLike | undefined;
    try {
      await sendMailNode.run!(transientCtx);
    } catch (err) {
      caughtTransient = err as NodeErrorLike;
    }
    expect(caughtTransient?.name).toBe("NodeError");
    expect(caughtTransient?.retryable).toBe(true);

    const authFailSrv = startMockSmtpServer({
      authMode: "PLAIN",
      expectedUser: "alice",
      expectedPass: "correct",
    });
    activeServers.push(authFailSrv.stop);

    const authFailCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: authFailSrv.port,
      secure: false,
      disableStartTls: true,
      user: "alice",
      password: "wrong",
      from: "alice@example.com",
      to: "dest@example.com",
      subject: "Bad Auth",
      format: "text",
      text: "hi",
    });

    let caughtPermanent: NodeErrorLike | undefined;
    try {
      await sendMailNode.run!(authFailCtx);
    } catch (err) {
      caughtPermanent = err as NodeErrorLike;
    }
    expect(caughtPermanent?.name).toBe("NodeError");
    expect(caughtPermanent?.retryable).toBe(false);
  });

  it("fails when requireTls is true and server lacks STARTTLS, and aborts on signal", async () => {
    const plainSrv = startMockSmtpServer({
      authMode: "NONE",
      advertiseStartTls: false,
    });
    activeServers.push(plainSrv.stop);

    const tlsReqCtx = createMockRunContext([{ json: {} }], {
      host: "127.0.0.1",
      port: plainSrv.port,
      secure: false,
      disableStartTls: false,
      requireTls: true,
      from: "a@example.com",
      to: "b@example.com",
      subject: "TLS Required",
      format: "text",
      text: "hi",
    });

    await expect(sendMailNode.run!(tlsReqCtx)).rejects.toThrow(/STARTTLS/);

    const hangSrv = startMockSmtpServer({
      authMode: "NONE",
      hangAfterData: true,
    });
    activeServers.push(hangSrv.stop);

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);

    const abortCtx = createMockRunContext(
      [{ json: {} }],
      {
        host: "127.0.0.1",
        port: hangSrv.port,
        secure: false,
        disableStartTls: true,
        timeoutMs: 5000,
        from: "a@example.com",
        to: "b@example.com",
        subject: "Abort",
        format: "text",
        text: "hi",
      },
      {},
      controller.signal,
    );

    await expect(sendMailNode.run!(abortCtx)).rejects.toThrow(/aborted/i);
  });
});
