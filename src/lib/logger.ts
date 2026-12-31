const REDACT_KEY_PATTERN =
  /password|secret|token|authorization|cookie|otp|totp|qrpayload|signature|sessionid|fcmtoken|apikey|card|cvv|phone|email/i;

const MAX_DEPTH = 4;

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[TRUNCATED]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    if (value.startsWith("BYT1:")) return "[REDACTED_QR]";
    if (value.length > 240) return `${value.slice(0, 240)}…[TRIMMED]`;
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = REDACT_KEY_PATTERN.test(k) ? "[REDACTED]" : redactValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

export interface LogEntry {
  level: "info" | "warn" | "error";
  event: string;
  requestId?: string;
  timestamp: string;
  meta?: Record<string, unknown>;
}

function emit(
  level: "info" | "warn" | "error",
  event: string,
  meta?: Record<string, unknown>,
  requestId?: string
): void {
  const entry: LogEntry = {
    level,
    event,
    ...(requestId ? { requestId } : {}),
    timestamp: new Date().toISOString(),
    ...(meta ? { meta: redactValue(meta) as Record<string, unknown> } : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

export const logger = {
  info: (event: string, meta?: Record<string, unknown>, requestId?: string) =>
    emit("info", event, meta, requestId),
  warn: (event: string, meta?: Record<string, unknown>, requestId?: string) =>
    emit("warn", event, meta, requestId),
  error: (event: string, meta?: Record<string, unknown>, requestId?: string) =>
    emit("error", event, meta, requestId),
};
