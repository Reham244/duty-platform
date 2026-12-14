import type { NextFunction, Request, Response } from "express";
import { audit, logSystem } from "../modules/logs/logs.service.js";
import { AppError } from "../shared/errors.js";
import type { AuthUser } from "../shared/types.js";

// Every error ends here. A broken rule (AppError) becomes a clear message. Anything else is a bug:
// it is written to the system log with its details, and the person gets a safe message.
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  const user = res.locals.user as AuthUser | undefined;
  if (err instanceof AppError) {
    if (err.status === 403) {
      audit(user ?? null, "access.denied", `Tried ${req.method} ${req.originalUrl}: ${err.message}`, undefined, "denied");
    }
    res.status(err.status).json({ error: err.message });
    return;
  }
  console.error(err);
  const e = err as { message?: string; stack?: string; code?: string; sqlMessage?: string };
  logSystem("error", "app", e.message ?? "Unhandled error", {
    method: req.method,
    path: req.originalUrl,
    userId: user?.id,
    details: { code: e.code, sqlMessage: e.sqlMessage, stack: e.stack },
  });
  res.status(500).json({ error: "Server error. Look at the backend terminal for details." });
}
