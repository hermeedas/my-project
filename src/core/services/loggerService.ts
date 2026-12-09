// ─── KARIXO LOGGER SERVICE ────────────────────────────────────────────────
// In-memory ring (bounded) + console in development. In production, error
// level also forwards to Sentry (errors only — P5) with PII scrubbed at
// ingest. The old client-relative `POST /api/logs` sink is gone: there was
// never a route for it, so server errors were silently dropped (P5 removed
// the dead code; server-side capture now goes to Sentry, which is
// fire-and-forget and out-of-band — a Sentry outage never affects business
// logic).

import { scrubValue } from "@/core/observability/scrub";

type LogLevel = "debug" | "info" | "warn" | "error";

interface LogEntry {
  level: LogLevel;
  message: string;
  data?: Record<string, unknown>;
  timestamp: string;
}

class LoggerService {
  private logs: LogEntry[] = [];
  private maxLogs = 1000;

  private format(level: LogLevel, message: string, data?: Record<string, unknown>): LogEntry {
    return {
      level,
      message,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  private log(level: LogLevel, message: string, data?: Record<string, unknown>) {
    // PII scrub at ingest: every value that enters the ring (and later Sentry)
    // is scrubbed, so a stray phone/email/IP in `data` never leaves the app.
    const scrubbedData = data ? (scrubValue(data) as Record<string, unknown>) : undefined;
    const entry = this.format(level, message, scrubbedData);
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(-this.maxLogs);
    }

    const prefix = {
      debug: "🔍",
      info: "ℹ️",
      warn: "⚠️",
      error: "❌",
    }[level];

    if (process.env.NODE_ENV === "development") {
      console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](
        `${prefix} [${entry.timestamp}] ${message}`,
        scrubbedData || ""
      );
    }

    // In production, forward errors to Sentry (errors only).
    if (level === "error" && process.env.NODE_ENV === "production") {
      void this.captureToSentry(entry);
    }
  }

  /**
   * Fire-and-forget Sentry capture (P5). Lazy dynamic import keeps the
   * Sentry SDK out of any client bundle that imports this service, and
   * without a configured DSN the whole path is a no-op.
   */
  private async captureToSentry(entry: LogEntry): Promise<void> {
    try {
      if (!process.env.SENTRY_DSN) return;
      const Sentry = await import("@sentry/nextjs");
      const err = new Error(entry.message);
      Sentry.captureException(err, {
        tags: { source: "loggerService", level: entry.level },
        extra: { data: entry.data, loggedAt: entry.timestamp },
      });
    } catch {
      // Never let observability break the app.
    }
  }

  debug(message: string, data?: Record<string, unknown>) {
    this.log("debug", message, data);
  }

  info(message: string, data?: Record<string, unknown>) {
    this.log("info", message, data);
  }

  warn(message: string, data?: Record<string, unknown>) {
    this.log("warn", message, data);
  }

  error(message: string, data?: Record<string, unknown>) {
    this.log("error", message, data);
  }

  getLogs(level?: LogLevel): LogEntry[] {
    return level ? this.logs.filter((l) => l.level === level) : [...this.logs];
  }

  clearLogs() {
    this.logs = [];
  }
}

export const loggerService = new LoggerService();
