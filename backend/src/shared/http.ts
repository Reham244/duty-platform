import type { Request, RequestHandler, Response } from "express";

// Lets a route handler be async. Any error it throws goes to the error handler.
type Handler = (req: Request, res: Response) => Promise<void> | void;
export const h =
  (fn: Handler): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };

// Small helpers to read what the client sent, whatever it is.
export const bodyOf = (req: Request): Record<string, unknown> => (req.body ?? {}) as Record<string, unknown>;
export const text = (value: unknown): string => (typeof value === "string" ? value : "");
export const int = (value: unknown): number => (typeof value === "number" || typeof value === "string" ? Number(value) : NaN);
export const idList = (value: unknown): number[] =>
  Array.isArray(value) ? value.map(Number).filter((n) => Number.isInteger(n)) : [];
export const stageParam = (value: unknown): string => (typeof value === "string" && value ? value : "all");

export const ok = (res: Response): void => {
  res.json({ ok: true });
};
