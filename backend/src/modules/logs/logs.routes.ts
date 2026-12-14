import { Router } from "express";
import { requirePermission } from "../../middleware/permissions.js";
import { h, text } from "../../shared/http.js";
import { findAudit, findSystem } from "./logs.repo.js";

export const logsRoutes = Router();

const limitOf = (value: unknown, fallback: number): number => Math.min(500, Math.max(1, Number(value ?? fallback) || fallback));

// The audit log: who did what and when.
logsRoutes.get("/audit", requirePermission("view_audit_log"), h(async (req, res) => {
  res.json(
    await findAudit({
      from: text(req.query.from) || "1970-01-01",
      to: text(req.query.to) || "2999-12-31",
      actor: text(req.query.actor),
      action: text(req.query.action),
      q: text(req.query.q),
      limit: limitOf(req.query.limit, 200),
    }),
  );
}));

// The system log: API requests, errors and scheduled jobs.
logsRoutes.get("/logs/system", requirePermission("view_system_log"), h(async (req, res) => {
  res.json(
    await findSystem({
      from: text(req.query.from) || "1970-01-01",
      to: text(req.query.to) || "2999-12-31",
      level: text(req.query.level),
      source: text(req.query.source),
      method: text(req.query.method),
      user: text(req.query.user),
      q: text(req.query.q),
      limit: limitOf(req.query.limit, 300),
    }),
  );
}));
