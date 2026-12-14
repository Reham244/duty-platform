import type { NextFunction, Request, Response } from "express";
import { logSystem } from "../modules/logs/logs.service.js";
import type { LogLevel } from "../modules/logs/logs.service.js";
import type { AuthUser } from "../shared/types.js";

// Addresses that are called all the time. They are logged only when they fail.
const QUIET = ["/notifications/unread-count", "/health", "/logs/"];

// Logs every request: method, address, status and how long it took.
export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const started = Date.now();
  res.on("finish", () => {
    const path = req.originalUrl;
    if (res.statusCode < 400 && QUIET.some((q) => path.startsWith(q))) return;
    const user = res.locals.user as AuthUser | undefined;
    const level: LogLevel = res.statusCode >= 500 ? "error" : res.statusCode >= 400 ? "warn" : "info";
    logSystem(level, "http", `${req.method} ${path} ${res.statusCode}`, {
      method: req.method,
      path,
      status: res.statusCode,
      durationMs: Date.now() - started,
      userId: user?.id,
    });
  });
  next();
}
