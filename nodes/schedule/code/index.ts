import type { Node, TimerHandle } from "../../../notch-node.d.ts";

export interface IParsedCron {
  minutes: number[];
  hours: number[];
  daysOfMonth: Set<number>;
  months: number[];
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

export function parseCronExpression(expression: string): IParsedCron {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) {
    throw new Error(
      `schedule: invalid cron expression "${expression}" (expected 5 fields: min hour dom month dow)`,
    );
  }
  return {
    minutes: Array.from(parseCronField(parts[0]!, 0, 59, "minute")).sort(
      (a, b) => a - b,
    ),
    hours: Array.from(parseCronField(parts[1]!, 0, 23, "hour")).sort(
      (a, b) => a - b,
    ),
    daysOfMonth: parseCronField(parts[2]!, 1, 31, "day-of-month"),
    months: Array.from(parseCronField(parts[3]!, 1, 12, "month")).sort(
      (a, b) => a - b,
    ),
    daysOfWeek: parseCronField(parts[4]!, 0, 7, "day-of-week", true),
    domWildcard: parts[2] === "*",
    dowWildcard: parts[4] === "*",
  };
}

interface IZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function createFormatter(timezone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function getZonedParts(
  epochMs: number,
  formatter: Intl.DateTimeFormat,
): IZonedParts {
  const parts = formatter.formatToParts(new Date(epochMs));
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === "year") year = Number(part.value);
    else if (part.type === "month") month = Number(part.value);
    else if (part.type === "day") day = Number(part.value);
    else if (part.type === "hour") hour = Number(part.value) % 24;
    else if (part.type === "minute") minute = Number(part.value);
  }
  return { year, month, day, hour, minute };
}

function compareWallTime(a: IZonedParts, b: IZonedParts): number {
  return (
    Date.UTC(a.year, a.month - 1, a.day, a.hour, a.minute) -
    Date.UTC(b.year, b.month - 1, b.day, b.hour, b.minute)
  );
}

function resolveZonedWallTime(
  target: IZonedParts,
  formatter: Intl.DateTimeFormat,
): number {
  let candidate = Date.UTC(
    target.year,
    target.month - 1,
    target.day,
    target.hour,
    target.minute,
    0,
    0,
  );
  for (let i = 0; i < 3; i++) {
    const actual = getZonedParts(candidate, formatter);
    const diff = compareWallTime(target, actual);
    if (diff === 0) break;
    candidate += diff;
  }
  const check = getZonedParts(candidate, formatter);
  if (compareWallTime(check, target) === 0) {
    const earlier = candidate - 3_600_000;
    if (compareWallTime(getZonedParts(earlier, formatter), target) === 0) {
      return earlier;
    }
    return candidate;
  }
  let lo = candidate - 7_200_000;
  let hi = candidate + 7_200_000;
  while (compareWallTime(getZonedParts(lo, formatter), target) >= 0) {
    lo -= 3_600_000;
  }
  while (compareWallTime(getZonedParts(hi, formatter), target) < 0) {
    hi += 3_600_000;
  }
  while (hi - lo > 60_000) {
    const mid = Math.floor((lo + hi) / 120_000) * 60_000;
    const midVal = mid <= lo ? lo + 60_000 : mid;
    if (compareWallTime(getZonedParts(midVal, formatter), target) >= 0) {
      hi = midVal;
    } else {
      lo = midVal;
    }
  }
  return hi;
}

function matchesCronDay(
  year: number,
  month: number,
  day: number,
  cron: IParsedCron,
): boolean {
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (!cron.domWildcard && !cron.dowWildcard) {
    return cron.daysOfMonth.has(day) || cron.daysOfWeek.has(dow);
  }
  return cron.daysOfMonth.has(day) && cron.daysOfWeek.has(dow);
}

export function getNextCronDate(
  cron: IParsedCron,
  after: Date = new Date(),
  timezone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
): Date {
  const formatter = createFormatter(timezone);
  const afterMs = after.getTime();
  const startParts = getZonedParts(afterMs - 7_200_000, formatter);
  const maxYear = startParts.year + 8;

  for (let year = startParts.year; year <= maxYear; year++) {
    for (const month of cron.months) {
      if (year === startParts.year && month < startParts.month) continue;
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      for (let day = 1; day <= daysInMonth; day++) {
        if (
          year === startParts.year &&
          month === startParts.month &&
          day < startParts.day
        ) {
          continue;
        }
        if (!matchesCronDay(year, month, day, cron)) continue;
        for (const hour of cron.hours) {
          for (const minute of cron.minutes) {
            const epochMs = resolveZonedWallTime(
              { year, month, day, hour, minute },
              formatter,
            );
            if (epochMs > afterMs) return new Date(epochMs);
          }
        }
      }
    }
  }
  throw new Error("schedule: no matching cron fire time within 8 years");
}

function parseCronField(
  field: string,
  min: number,
  max: number,
  label: string,
  wrapSunday = false,
): Set<number> {
  const result = new Set<number>();
  for (const segment of field.split(",")) {
    const [rangePart, stepPart] = segment.split("/");
    if (!rangePart || segment.split("/").length > 2) {
      throw new Error(`schedule: invalid ${label} cron segment "${segment}"`);
    }
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) {
      throw new Error(`schedule: invalid step "${stepPart}" in "${segment}"`);
    }
    let start = min;
    let end = max;
    if (rangePart !== "*") {
      if (rangePart.includes("-")) {
        const bounds = rangePart.split("-");
        if (bounds.length !== 2) {
          throw new Error(`schedule: invalid range "${rangePart}"`);
        }
        start = Number(bounds[0]);
        end = Number(bounds[1]);
      } else {
        start = Number(rangePart);
        end = stepPart !== undefined ? max : start;
      }
    }
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < min ||
      end > max ||
      start > end
    ) {
      throw new Error(
        `schedule: ${label} value "${segment}" out of bounds (${min}-${max})`,
      );
    }
    for (let v = start; v <= end; v += step) {
      result.add(wrapSunday && v === 7 ? 0 : v);
    }
  }
  return result;
}

const scheduleNode: Node = {
  async start(ctx) {
    const cronExpr = (await ctx.param<string | undefined>("cron")) ?? "";
    const timezone =
      (await ctx.param<string | undefined>("timezone")) ??
      Intl.DateTimeFormat().resolvedOptions().timeZone;
    const intervalMs =
      (await ctx.param<number | undefined>("intervalMs")) ?? 0;
    const emitOnStart =
      (await ctx.param<boolean | undefined>("emitOnStart")) ?? false;

    if (!cronExpr && intervalMs < 1000) {
      throw new Error(
        'schedule: provide either a 5-field "cron" expression or "intervalMs" >= 1000',
      );
    }

    if (cronExpr) {
      createFormatter(timezone);
    }
    const parsedCron = cronExpr ? parseCronExpression(cronExpr) : undefined;
    const emitTick = async () => {
      await ctx.emit([{ json: { timestamp: new Date().toISOString() } }]);
    };

    if (ctx.mode === "manual") {
      return {
        async triggerNow() {
          await emitTick();
        },
        async stop() {},
      };
    }

    if (emitOnStart) {
      await emitTick();
    }

    let handle: TimerHandle | undefined;
    let closed = false;

    const armNextCron = () => {
      if (closed || !parsedCron || ctx.signal.aborted) return;
      const next = getNextCronDate(parsedCron, new Date(), timezone);
      handle = ctx.at(next, async () => {
        if (closed || ctx.signal.aborted) return;
        await emitTick();
        armNextCron();
      });
    };

    if (parsedCron) {
      armNextCron();
    } else {
      handle = ctx.every(intervalMs, emitTick);
    }

    return {
      async stop() {
        closed = true;
        handle?.cancel();
      },
    };
  },
};

export default scheduleNode;
