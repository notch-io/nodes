import type {
  Node,
  TimerHandle,
  TriggerContext,
  TriggerHandle,
} from "../../../notch-node.d.ts";
import {
  createInputError,
  pollImapMailbox,
  type ImapClientFactory,
  type ImapConnectionConfig,
  type ImapFetchOptions,
} from "./ImapReader";

export {
  pollImapMailbox,
  type ImapClientFactory,
  type ImapClientLike,
  type ImapConnectionConfig,
  type ImapFetchOptions,
  type ImapFetchedMessage,
  type ImapMailboxLock,
  type ImapPollResult,
} from "./ImapReader";

/** Starts the emailReadImap trigger with optional clientFactory injection for testing. */
export async function startEmailReadImap(
  ctx: TriggerContext,
  clientFactory?: ImapClientFactory,
): Promise<TriggerHandle> {
  const host = (await ctx.param<string>("host"))?.trim();
  if (!host) {
    throw createInputError("IMAP host is required");
  }

  const user = (await ctx.param<string>("user"))?.trim();
  if (!user) {
    throw createInputError("IMAP user is required");
  }

  const password = await ctx.param<string>("password");
  if (!password) {
    throw createInputError("IMAP password is required");
  }

  const port = (await ctx.param<number>("port")) ?? 993;
  const secure = (await ctx.param<boolean>("secure")) ?? true;
  const allowUnauthorizedCerts =
    (await ctx.param<boolean>("allowUnauthorizedCerts")) ?? false;
  const timeoutMs = (await ctx.param<number>("timeoutMs")) ?? 30000;
  const mailbox = (await ctx.param<string>("mailbox"))?.trim() || "INBOX";
  const pollIntervalMs = (await ctx.param<number>("pollIntervalMs")) ?? 60000;
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 1000) {
    throw createInputError("pollIntervalMs must be at least 1000ms");
  }

  const batchSize = (await ctx.param<number>("batchSize")) ?? 20;
  const postProcessRaw =
    (await ctx.param<string>("postProcessAction")) ?? "read";
  const postProcessAction =
    postProcessRaw === "nothing" ? ("nothing" as const) : ("read" as const);
  const unseenOnly = (await ctx.param<boolean>("unseenOnly")) ?? true;
  const downloadAttachments =
    (await ctx.param<boolean>("downloadAttachments")) ?? false;
  const maxAttachmentBytes =
    (await ctx.param<number>("maxAttachmentBytes")) ?? 5 * 1024 * 1024;

  const stateKey = `lastUid:${mailbox}`;
  let polling = false;
  let stopped = false;
  let timer: TimerHandle | undefined;

  const runPoll = async () => {
    if (polling || stopped || ctx.signal.aborted) return;
    polling = true;
    try {
      const savedUid = await ctx.state.get(stateKey);
      const lastSeenUid =
        typeof savedUid === "number" && Number.isFinite(savedUid)
          ? savedUid
          : 0;

      const config: ImapConnectionConfig = {
        host,
        port,
        secure,
        user,
        password,
        allowUnauthorizedCerts,
        timeoutMs,
        signal: ctx.signal,
      };
      const options: ImapFetchOptions = {
        mailbox,
        batchSize,
        postProcessAction,
        unseenOnly,
        lastSeenUid,
        downloadAttachments,
        maxAttachmentBytes,
      };

      const result = await pollImapMailbox(config, options, clientFactory);
      if (result.items.length > 0) {
        const ack = await ctx.emit(result.items);
        if (!ack.accepted) {
          return;
        }
      }

      if (result.highestUid > lastSeenUid) {
        await ctx.state.set(stateKey, result.highestUid);
      }
    } catch (err) {
      if (!stopped && !ctx.signal.aborted) {
        ctx.fail(err instanceof Error ? err : new Error(String(err)));
      }
    } finally {
      polling = false;
    }
  };

  if (ctx.mode === "manual") {
    await runPoll();
    return {
      stop: () => {
        stopped = true;
      },
      triggerNow: runPoll,
    };
  }

  const onAbort = () => {
    stopped = true;
    timer?.cancel();
  };
  ctx.signal.addEventListener("abort", onAbort, { once: true });

  await runPoll();
  if (!stopped && !ctx.signal.aborted) {
    timer = ctx.every(pollIntervalMs, runPoll);
  }

  return {
    stop: () => {
      stopped = true;
      timer?.cancel();
      ctx.signal.removeEventListener("abort", onAbort);
    },
    triggerNow: runPoll,
  };
}

const emailReadImapNode: Node = {
  async start(ctx) {
    return startEmailReadImap(ctx);
  },
};

export default emailReadImapNode;
