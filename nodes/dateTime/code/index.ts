import type {
  Item,
  JsonValue,
  Node,
  NodeErrorLike,
} from "../../../notch-node.d.ts";

type DateUnit =
  | "milliseconds"
  | "seconds"
  | "minutes"
  | "hours"
  | "days"
  | "weeks"
  | "months"
  | "years";

type RoundUnit = "second" | "minute" | "hour" | "day" | "month" | "year";
type DatePart =
  | "year"
  | "month"
  | "day"
  | "hour"
  | "minute"
  | "second"
  | "millisecond"
  | "weekday";

interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  millisecond: number;
  weekday: number;
}

const unitMs: Record<Exclude<DateUnit, "months" | "years">, number> = {
  milliseconds: 1,
  seconds: 1000,
  minutes: 60_000,
  hours: 3_600_000,
  days: 86_400_000,
  weeks: 604_800_000,
};

const weekdayShortMap: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function createInputError(message: string): NodeErrorLike {
  const err = new Error(message) as NodeErrorLike;
  err.name = "NodeError";
  err.code = "INVALID_INPUT";
  err.retryable = false;
  return err;
}

function parseDateInput(value: unknown, fieldName: string): Date {
  if (typeof value === "number" && Number.isFinite(value)) {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (typeof value === "string" && value.trim().length > 0) {
    const trimmed = value.trim();
    const numeric = Number(trimmed);
    const d =
      /^-?\d+(\.\d+)?$/.test(trimmed) && Number.isFinite(numeric)
        ? new Date(numeric)
        : new Date(trimmed);
    if (!Number.isNaN(d.getTime())) return d;
  }
  throw createInputError(`Invalid date in "${fieldName}"`);
}

function validateTimeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return tz;
  } catch {
    throw createInputError(`Invalid IANA timezone "${tz}"`);
  }
}

function getTimeZoneParts(date: Date, timezone?: string): DateParts {
  if (!timezone) {
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
      hour: date.getUTCHours(),
      minute: date.getUTCMinutes(),
      second: date.getUTCSeconds(),
      millisecond: date.getUTCMilliseconds(),
      weekday: date.getUTCDay(),
    };
  }

  const tz = validateTimeZone(timezone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
    hour12: false,
  });

  const map: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") {
      map[part.type] = part.value;
    }
  }

  const rawHour = Number(map.hour ?? "0");
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(map.minute),
    second: Number(map.second),
    millisecond: date.getUTCMilliseconds(),
    weekday: weekdayShortMap[map.weekday ?? "Sun"] ?? 0,
  };
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, "0");
}

function formatCustom(date: Date, pattern: string, timezone?: string): string {
  const parts = getTimeZoneParts(date, timezone);
  return pattern
    .replaceAll("YYYY", pad(parts.year, 4))
    .replaceAll("MM", pad(parts.month))
    .replaceAll("DD", pad(parts.day))
    .replaceAll("HH", pad(parts.hour))
    .replaceAll("mm", pad(parts.minute))
    .replaceAll("ss", pad(parts.second))
    .replaceAll("SSS", pad(parts.millisecond, 3));
}

function formatDateValue(
  date: Date,
  format: string,
  customFormat: string,
  timezone?: string,
): JsonValue {
  if (format === "unixMs") return date.getTime();
  if (format === "unixSeconds") return Math.floor(date.getTime() / 1000);
  if (format === "rfc2822") return date.toUTCString();
  if (format === "custom") return formatCustom(date, customFormat, timezone);
  if (timezone) {
    const p = getTimeZoneParts(date, timezone);
    return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}.${pad(p.millisecond, 3)}`;
  }
  return date.toISOString();
}

function shiftDate(date: Date, amount: number, unit: DateUnit): Date {
  if (!Number.isFinite(amount)) {
    throw createInputError("duration must be a finite number");
  }
  if (unit === "months" || unit === "years") {
    const next = new Date(date.getTime());
    const monthsToAdd = unit === "years" ? amount * 12 : amount;
    next.setUTCMonth(next.getUTCMonth() + monthsToAdd);
    return next;
  }
  return new Date(date.getTime() + amount * unitMs[unit]);
}

function diffDates(start: Date, end: Date, unit: DateUnit): number {
  const diffMs = end.getTime() - start.getTime();
  if (unit === "months") {
    return (
      (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      (end.getUTCMonth() - start.getUTCMonth())
    );
  }
  if (unit === "years") {
    return end.getUTCFullYear() - start.getUTCFullYear();
  }
  return diffMs / unitMs[unit];
}

function roundDateValue(
  date: Date,
  mode: "startOf" | "endOf",
  unit: RoundUnit,
): Date {
  const d = new Date(date.getTime());
  const isEnd = mode === "endOf";

  if (unit === "second") {
    d.setUTCMilliseconds(isEnd ? 999 : 0);
    return d;
  }
  if (unit === "minute") {
    d.setUTCSeconds(isEnd ? 59 : 0, isEnd ? 999 : 0);
    return d;
  }
  if (unit === "hour") {
    d.setUTCMinutes(isEnd ? 59 : 0, isEnd ? 59 : 0, isEnd ? 999 : 0);
    return d;
  }
  if (unit === "day") {
    d.setUTCHours(
      isEnd ? 23 : 0,
      isEnd ? 59 : 0,
      isEnd ? 59 : 0,
      isEnd ? 999 : 0,
    );
    return d;
  }
  if (unit === "month") {
    if (isEnd) {
      d.setUTCMonth(d.getUTCMonth() + 1, 0);
      d.setUTCHours(23, 59, 59, 999);
    } else {
      d.setUTCDate(1);
      d.setUTCHours(0, 0, 0, 0);
    }
    return d;
  }
  if (isEnd) {
    d.setUTCMonth(11, 31);
    d.setUTCHours(23, 59, 59, 999);
  } else {
    d.setUTCMonth(0, 1);
    d.setUTCHours(0, 0, 0, 0);
  }
  return d;
}

function extractDatePart(
  date: Date,
  part: DatePart,
  timezone?: string,
): number {
  const parts = getTimeZoneParts(date, timezone);
  return parts[part];
}

const dateTimeNode: Node = {
  async run(ctx) {
    return ctx.each(async (item, index): Promise<Item> => {
      const operation =
        (await ctx.param<string>("operation", index)) ?? "getCurrentDate";
      const format = (await ctx.param<string>("format", index)) ?? "iso";
      const customFormat =
        (await ctx.param<string>("customFormat", index)) ??
        "YYYY-MM-DD HH:mm:ss";
      const timezone =
        (await ctx.param<string>("timezone", index))?.trim() || undefined;
      const outputFieldName =
        (await ctx.param<string>("outputFieldName", index))?.trim() || "date";

      let result: JsonValue;

      if (operation === "getCurrentDate") {
        result = formatDateValue(new Date(), format, customFormat, timezone);
      } else if (operation === "formatDate") {
        const input = parseDateInput(await ctx.param("date", index), "date");
        result = formatDateValue(input, format, customFormat, timezone);
      } else if (
        operation === "addToDate" ||
        operation === "subtractFromDate"
      ) {
        const input = parseDateInput(await ctx.param("date", index), "date");
        const duration = (await ctx.param<number>("duration", index)) ?? 1;
        const unit = ((await ctx.param<string>("unit", index)) ??
          "days") as DateUnit;
        const signed = operation === "subtractFromDate" ? -duration : duration;
        result = shiftDate(input, signed, unit).toISOString();
      } else if (operation === "getTimeBetweenDates") {
        const start = parseDateInput(await ctx.param("date", index), "date");
        const end = parseDateInput(
          await ctx.param("endDate", index),
          "endDate",
        );
        const unit = ((await ctx.param<string>("unit", index)) ??
          "days") as DateUnit;
        result = diffDates(start, end, unit);
      } else if (operation === "roundDate") {
        const input = parseDateInput(await ctx.param("date", index), "date");
        const mode =
          (await ctx.param<string>("roundMode", index)) === "endOf"
            ? "endOf"
            : "startOf";
        const unit = ((await ctx.param<string>("roundUnit", index)) ??
          "day") as RoundUnit;
        result = roundDateValue(input, mode, unit).toISOString();
      } else if (operation === "extractDate") {
        const input = parseDateInput(await ctx.param("date", index), "date");
        const part = ((await ctx.param<string>("part", index)) ??
          "year") as DatePart;
        result = extractDatePart(input, part, timezone);
      } else {
        throw createInputError(`Unsupported dateTime operation: ${operation}`);
      }

      return {
        json: {
          ...item.json,
          [outputFieldName]: result,
        },
        ...(item.binary ? { binary: item.binary } : {}),
        from: [{ input: "main", index }],
      };
    });
  },
};

export default dateTimeNode;
