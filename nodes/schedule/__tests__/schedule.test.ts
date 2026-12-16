import { afterEach, describe, expect, it, setSystemTime } from "bun:test";
import scheduleNode, {
  getNextCronDate,
  parseCronExpression,
} from "../code/index.ts";

describe("schedule node (T-004, T-501)", () => {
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
      new Date("2026-03-08T06:00:00Z"),
      "America/New_York",
    );
    expect(next.toISOString()).toBe("2026-03-08T07:00:00.000Z");
  });

  it("handles DST fall-back (repeated local time fires once)", () => {
    const cron = parseCronExpression("30 1 * * *");
    const first = getNextCronDate(
      cron,
      new Date("2026-11-01T04:00:00Z"),
      "America/New_York",
    );
    expect(first.toISOString()).toBe("2026-11-01T05:30:00.000Z");

    const second = getNextCronDate(cron, first, "America/New_York");
    expect(second.toISOString()).toBe("2026-11-02T06:30:00.000Z");
  });

  it("rejects intervalMs < 1000", async () => {
    const controller = new AbortController();
    const ctx = {
      signal: controller.signal,
      mode: "daemon" as const,
      param: async <T>(name: string): Promise<T> =>
        (name === "intervalMs" ? 500 : undefined) as T,
      log: () => {},
      state: { get: async () => undefined, set: async () => {} },
      http: { fetch },
      emit: async () => ({ accepted: true }),
      fail: () => {},
      at: () => ({ cancel: () => {} }),
      every: () => ({ cancel: () => {} }),
    };
    await expect(scheduleNode.start!(ctx)).rejects.toThrow(">= 1000");
  });

  it("chunks yearly cron timers via ctx.at without early emission", async () => {
    let fired = 0;
    let scheduledWhen: Date | undefined;
    const ctx = {
      signal: new AbortController().signal,
      mode: "daemon" as const,
      param: async <T>(name: string): Promise<T> => {
        if (name === "cron") return "0 0 1 1 *" as T;
        if (name === "timezone") return "UTC" as T;
        return undefined as T;
      },
      log: () => {},
      state: { get: async () => undefined, set: async () => {} },
      http: { fetch },
      emit: async () => {
        fired++;
        return { accepted: true };
      },
      fail: () => {},
      at: (when: Date) => {
        scheduledWhen = when;
        return { cancel: () => {} };
      },
      every: () => ({ cancel: () => {} }),
    };

    const handle = await scheduleNode.start!(ctx);
    expect(fired).toBe(0);
    expect(scheduledWhen).toBeDefined();
    expect(scheduledWhen!.getUTCMonth()).toBe(0);
    expect(scheduledWhen!.getUTCDate()).toBe(1);
    await handle.stop?.();
  });
});
