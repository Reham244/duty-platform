import { query, run } from "../../db/pool.js";
import type { AuditEntry, SystemLogEntry } from "../../shared/types.js";

export async function insertAudit(
  actorId: number | null,
  action: string,
  summary: string,
  details: string | null,
  outcome: string,
): Promise<void> {
  await run("INSERT INTO audit_log (actor_id, action, summary, details, outcome) VALUES (?, ?, ?, ?, ?)", [
    actorId, action, summary.slice(0, 500), details, outcome,
  ]);
}

export interface AuditFilter {
  from: string;
  to: string;
  actor: string; // an employee id, "system", or "" for everyone
  action: string;
  q: string;
  limit: number;
}

export async function findAudit(f: AuditFilter): Promise<AuditEntry[]> {
  const where: string[] = ["a.created_at >= ?", "a.created_at < DATE_ADD(?, INTERVAL 1 DAY)"];
  const params: unknown[] = [f.from, f.to];
  if (f.actor === "system") {
    where.push("a.actor_id IS NULL");
  } else if (f.actor) {
    where.push("a.actor_id = ?");
    params.push(Number(f.actor));
  }
  if (f.action) {
    where.push("a.action = ?");
    params.push(f.action);
  }
  if (f.q) {
    where.push("(a.summary LIKE ? OR e.full_name LIKE ?)");
    params.push(`%${f.q}%`, `%${f.q}%`);
  }
  const rows = await query<Omit<AuditEntry, "actorName" | "actorRole"> & { actorName: string | null; actorRole: string | null }>(
    `SELECT a.id AS id, a.created_at AS createdAt, a.actor_id AS actorId, e.full_name AS actorName,
            (SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.role_id
             WHERE er.employee_id = e.id ORDER BY r.hierarchy_level DESC, r.id LIMIT 1) AS actorRole,
            a.action AS action, a.summary AS summary, a.details AS details, a.outcome AS outcome
     FROM audit_log a LEFT JOIN employees e ON e.id = a.actor_id
     WHERE ${where.join(" AND ")}
     ORDER BY a.id DESC
     LIMIT ?`,
    [...params, f.limit],
  );
  return rows.map((r) => ({ ...r, actorName: r.actorName ?? "System" }));
}

export interface SystemExtra {
  method?: string | undefined;
  path?: string | undefined;
  status?: number | undefined;
  durationMs?: number | undefined;
  userId?: number | undefined;
  details?: unknown;
}

export async function insertSystem(level: string, source: string, message: string, extra: SystemExtra): Promise<void> {
  const details = extra.details === undefined ? null : JSON.stringify(extra.details).slice(0, 4000);
  await run(
    `INSERT INTO system_log (level, source, method, path, status, duration_ms, employee_id, message, details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      level, source, extra.method ?? null, extra.path?.slice(0, 300) ?? null, extra.status ?? null,
      extra.durationMs ?? null, extra.userId ?? null, message.slice(0, 500), details,
    ],
  );
}

export interface SystemFilter {
  from: string;
  to: string;
  level: string; // info, warn, error, "problems" (warnings and errors) or ""
  source: string;
  method: string;
  user: string;
  q: string;
  limit: number;
}

export async function findSystem(f: SystemFilter): Promise<SystemLogEntry[]> {
  const where: string[] = ["l.created_at >= ?", "l.created_at < DATE_ADD(?, INTERVAL 1 DAY)"];
  const params: unknown[] = [f.from, f.to];
  if (f.level === "problems") {
    where.push("l.level IN ('warn', 'error')");
  } else if (f.level) {
    where.push("l.level = ?");
    params.push(f.level);
  }
  if (f.source) {
    where.push("l.source = ?");
    params.push(f.source);
  }
  if (f.method) {
    where.push("l.method = ?");
    params.push(f.method);
  }
  if (f.user) {
    where.push("l.employee_id = ?");
    params.push(Number(f.user));
  }
  if (f.q) {
    where.push("(l.message LIKE ? OR l.path LIKE ?)");
    params.push(`%${f.q}%`, `%${f.q}%`);
  }
  return query<SystemLogEntry>(
    `SELECT l.id AS id, l.created_at AS createdAt, l.level AS level, l.source AS source, l.method AS method,
            l.path AS path, l.status AS status, l.duration_ms AS durationMs, l.employee_id AS userId,
            e.full_name AS userName, l.message AS message, l.details AS details
     FROM system_log l LEFT JOIN employees e ON e.id = l.employee_id
     WHERE ${where.join(" AND ")}
     ORDER BY l.id DESC
     LIMIT ?`,
    [...params, f.limit],
  );
}

// Old system log lines are removed so the table does not grow forever. The audit log is never purged.
export async function purgeSystem(days: number): Promise<number> {
  const result = await run("DELETE FROM system_log WHERE created_at < DATE_SUB(NOW(), INTERVAL ? DAY)", [days]);
  return result.affectedRows;
}
