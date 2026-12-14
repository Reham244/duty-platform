import { insertAudit, insertSystem, purgeSystem } from "./logs.repo.js";
import type { SystemExtra } from "./logs.repo.js";

export type LogLevel = "info" | "warn" | "error";
export type LogSource = "http" | "db" | "scheduler" | "app" | "sync";

// Writes one line in the audit log: who did what. It never throws and never blocks the request.
export function audit(
  actor: { id: number } | null,
  action: string,
  summary: string,
  details?: unknown,
  outcome: "ok" | "denied" | "error" = "ok",
): void {
  const raw = details === undefined ? null : JSON.stringify(details).slice(0, 2000);
  insertAudit(actor?.id ?? null, action, summary, raw, outcome).catch((e: Error) =>
    console.error("Could not write the audit log:", e.message),
  );
}

// Writes one line in the system log. It never throws and never blocks the request.
export function logSystem(level: LogLevel, source: LogSource, message: string, extra: SystemExtra = {}): void {
  insertSystem(level, source, message, extra).catch((e: Error) => console.error("Could not write the system log:", e.message));
}

export const purgeSystemLog = purgeSystem;
