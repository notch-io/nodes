import { describe, expect, it } from "bun:test";
import type {
  Item,
  JsonValue,
  NodeErrorLike,
  TimerHandle,
  TriggerContext,
} from "../../../notch-node.d.ts";
import {
  startEmailReadImap,
  type ImapClientFactory,
  type ImapClientLike,
  type ImapFetchedMessage,
} from "../code/index";

function createMimeEmail(opts: {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachmentName?: string;
  attachmentBody?: string;
}): Buffer {
  const boundary = "----=_Part_Test_123";
  const parts = [
    `From: ${opts.from}`,
    `To: ${opts.to}`,
    `Subject: ${opts.subject}`,
    "Message-ID: <msg-1@example.com>",
    "Date: Fri, 18 Dec 2026 07:00:00 +0000",
    "MIME-Version: 1.0",
  ];

  if (!opts.attachmentName) {
    parts.push("Content-Type: text/plain; charset=utf-8", "", opts.text);
  } else {
    parts.push(
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      opts.text,
      `--${boundary}`,
      `Content-Type: text/plain; name="${opts.attachmentName}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${opts.attachmentName}"`,
      "",
      Buffer.from(opts.attachmentBody ?? "", "utf8").toString("base64"),
      `--${boundary}--`,
    );
  }

  return Buffer.from(parts.join("\r\n"), "utf8");
}

function createMockImapFactory(
  messages: Array<{ uid: number; source: Buffer }>,
) {
  const markedSeen: number[][] = [];
  let lockReleased = 0;
  let loggedOut = 0;

  const factory: ImapClientFactory = () => {
    const client: ImapClientLike = {
      async connect() {},
      async getMailboxLock() {
        return {
          release() {
            lockReleased++;
          },
        };
      },
      async search() {
        return messages.map((m) => m.uid);
      },
      async *fetch(range): AsyncIterable<ImapFetchedMessage> {
        for (const msg of messages) {
          if (range.includes(msg.uid)) {
            yield { uid: msg.uid, source: msg.source };
          }
        }
      },
      async messageFlagsAdd(range) {
        markedSeen.push(range);
        return true;
      },
      async logout() {
        loggedOut++;
      },
      close() {},
    };
    return client;
  };

  return {
    factory,
    markedSeen,
    getStats: () => ({ lockReleased, loggedOut }),
  };
}

function createMockTriggerContext(
  mode: "manual" | "daemon",
  params: Record<string, unknown>,
  signal?: AbortSignal,
) {
  const emitted: Item[][] = [];
  const stateMap = new Map<string, JsonValue>();
  const failures: Error[] = [];
  const timers: Array<{
    ms: number;
    fn: () => void | Promise<void>;
    cancelled: boolean;
  }> = [];

  const ctx: TriggerContext = {
    mode,
    signal: signal ?? new AbortController().signal,
    param: async <T>(name: string): Promise<T> => params[name] as T,
    log: () => {},
    state: {
      get: async (key) => stateMap.get(key),
      set: async (key, value) => {
        stateMap.set(key, value);
      },
    },
    http: { fetch },
    emit: async (items) => {
      emitted.push(items);
      return { accepted: true };
    },
    fail: (err) => {
      failures.push(err);
    },
    at: () => ({ cancel() {} }),
    every: (ms, fn): TimerHandle => {
      const entry = { ms, fn, cancelled: false };
      timers.push(entry);
      return {
        cancel() {
          entry.cancelled = true;
        },
      };
    },
  };

  return { ctx, emitted, stateMap, failures, timers };
}

describe("emailReadImap trigger", () => {
  it("parses MIME emails and attachments, marks Seen, and persists lastUid", async () => {
    const raw = createMimeEmail({
      from: "Alice <alice@example.com>",
      to: "bob@example.com",
      subject: "Quarterly Report",
      text: "Please see attached.",
      attachmentName: "notes.txt",
      attachmentBody: "hello-imap",
    });

    const mockImap = createMockImapFactory([{ uid: 101, source: raw }]);
    const { ctx, emitted, stateMap, failures, getStats } = {
      ...createMockTriggerContext("manual", {
        host: "imap.example.com",
        user: "bob@example.com",
        password: "secret",
        mailbox: "INBOX",
        postProcessAction: "read",
        downloadAttachments: true,
      }),
      getStats: mockImap.getStats,
    };

    await startEmailReadImap(ctx, mockImap.factory);

    expect(failures).toEqual([]);
    expect(emitted).toHaveLength(1);
    expect(emitted[0][0].json.uid).toBe(101);
    expect(emitted[0][0].json.subject).toBe("Quarterly Report");
    expect(emitted[0][0].json.from).toEqual(["Alice <alice@example.com>"]);
    expect(emitted[0][0].json.attachments).toEqual([
      {
        filename: "notes.txt",
        contentType: "text/plain",
        size: 10,
        contentBase64: Buffer.from("hello-imap").toString("base64"),
      },
    ]);
    expect(mockImap.markedSeen).toEqual([[101]]);
    expect(stateMap.get("lastUid:INBOX")).toBe(101);
    expect(getStats()).toEqual({ lockReleased: 1, loggedOut: 1 });
  });

  it("deduplicates UIDs via ctx.state when postProcessAction is nothing and supports daemon stop", async () => {
    const messages = [
      {
        uid: 10,
        source: createMimeEmail({
          from: "a@example.com",
          to: "b@example.com",
          subject: "First",
          text: "one",
        }),
      },
    ];
    const mockImap = createMockImapFactory(messages);
    const { ctx, emitted, timers } = createMockTriggerContext("daemon", {
      host: "imap.example.com",
      user: "b@example.com",
      password: "secret",
      postProcessAction: "nothing",
      pollIntervalMs: 5000,
    });

    const handle = await startEmailReadImap(ctx, mockImap.factory);
    expect(emitted).toHaveLength(1);
    expect(mockImap.markedSeen).toEqual([]);
    expect(timers).toHaveLength(1);

    // Re-polling with same UID 10 should not emit again
    await handle.triggerNow?.();
    expect(emitted).toHaveLength(1);

    // New UID 11 arrives and should emit
    messages.push({
      uid: 11,
      source: createMimeEmail({
        from: "a@example.com",
        to: "b@example.com",
        subject: "Second",
        text: "two",
      }),
    });
    await handle.triggerNow?.();
    expect(emitted).toHaveLength(2);
    expect(emitted[1][0].json.subject).toBe("Second");

    await handle.stop?.();
    expect(timers[0].cancelled).toBe(true);
  });

  it("rejects invalid pollIntervalMs with INVALID_INPUT NodeError", async () => {
    const { ctx } = createMockTriggerContext("daemon", {
      host: "imap.example.com",
      user: "b@example.com",
      password: "secret",
      pollIntervalMs: 500,
    });

    let caught: NodeErrorLike | undefined;
    try {
      await startEmailReadImap(ctx);
    } catch (err) {
      caught = err as NodeErrorLike;
    }
    expect(caught?.name).toBe("NodeError");
    expect(caught?.code).toBe("INVALID_INPUT");
    expect(caught?.retryable).toBe(false);
  });
});
