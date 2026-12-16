import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import scheduleNode, {
  getNextCronDate,
  parseCronExpression,
} from "../code/index.ts";

describe("schedule node (T-004)", () => {
  afterEach(() => {
    setSystemTime();
  });

  it("ORs day-of-month and day-of-week when both are restricted", () => {
    const cron = parseCronExpression("0 0 13 * 5");
    const next = getNextCronDate(cron, new Date("2026-01-01T00:00:00Z"), "UTC");
    expect(next.toISOString()).toBe("2026-01-02T00:00:00.000Z");
  });

  it("handles DST spring-forward (skipped time fires at next valid instant)", () => {
    const cron = parseCronExpression("30 2 * * *");
    const next = getNextCronDate(
      cron,
      new Date("2026-03-08T06:00:00Z"), // 01:00 EST
      "America/New_York",
    );
    expect(next.toISOString()).toBe("2026-03-08T07:00:00.000Z"); // 03:00 EDT
  });

  it("handles DST fall-back (repeated local time fires once)", () => {
    const cron = parseCronExpression("30 1 * * *");
    const first = getNextCronDate(
      cron,
      new Date("2026-11-01T04:00:00Z"), // 00:00 EDT
      "America/New_York",
    );
    expect(first.toISOString()).toBe("2026-11-01T05:30:00.000Z"); // 01:30 EDT

    const second = getNextCronDate(cron, first, "America/New_York");
    expect(second.toISOString()).toBe("2026-11-02T06:30:00.000Z"); // 01:30 EST next day
  });

  it("rejects intervalMs < 1000", async () => {
    const controller = new AbortController();
    const ctx = {
      emit: () => {},
      emitError: () => {},
      getMode: () => "trigger" as const,
      getNodeParameter: <T>(name: string, fallback?: T): T =>
        (name === "intervalMs" ? 500 : fallback) as T,
      getAbortSignal: () => controller.signal,
    };
    await expect(scheduleNode.trigger!.call(ctx as never)).rejects.toThrow(
      ">= 1000",
    );
  });

  it("chunks 60-day and yearly cron timers without TimeoutOverflowWarning or early emission", async () => {
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;
    const delays: number[] = [];
    const callbacks: Array<{ fn: () => void; target: number }> = [];
    let now = new Date("2026-01-01T00:00:00Z").getTime();
    setSystemTime(now);

    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      const delay = ms ?? 0;
      delays.push(delay);
      const entry = { fn, target: now + delay };
      callbacks.push(entry);
      return entry as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;
    globalThis.clearTimeout = ((id: ReturnType<typeof setTimeout>) => {
      const idx = callbacks.indexOf(id as unknown as { fn: () => void; target: number });
      if (idx !== -1) callbacks.splice(idx, 1);
    }) as typeof clearTimeout;

    try {
      const emitted: number[] = [];
      const controller = new AbortController();
      const ctx = {
        emit: () => emitted.push(now),
        emitError: () => {},
        getMode: () => "trigger" as const,
        getNodeParameter: <T>(name: string, fallback?: T): T => {
          if (name === "cron") return "0 0 1 1 *" as T; // yearly: 2027-01-01
          if (name === "timezone") return "UTC" as T;
          return fallback as T;
        },
        getAbortSignal: () => controller.signal,
      };

      const handle = await scheduleNode.trigger!.call(ctx as never);

      // Step through all chunked timers until first fire
      while (emitted.length === 0 && callbacks.length > 0) {
        const nextCb = callbacks.shift()!;
        expect(nextCb.target - now).toBeLessThanOrEqual(2_147_000_000);
        now = nextCb.target;
        setSystemTime(now);
        nextCb.fn();
      }

      expect(emitted).toEqual([new Date("2027-01-01T00:00:00Z").getTime()]);
      expect(Math.max(...delays)).toBeLessThanOrEqual(2_147_000_000);
      await handle.closeFunction?.();
    } finally {
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  });
});
