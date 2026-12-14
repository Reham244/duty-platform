import { query, run } from "../../db/pool.js";
import type { AppNotification, DutyRow } from "../../shared/types.js";
import { ACTIVE_ON, DUTY_SELECT, NOT_CANCELLED } from "../duties/duties.repo.js";

export async function insertNotification(
  employeeId: number,
  kind: string,
  title: string,
  body: string,
  createdBy: number | null,
): Promise<void> {
  await run("INSERT INTO notifications (employee_id, kind, title, body, created_by) VALUES (?, ?, ?, ?, ?)", [
    employeeId, kind, title, body.slice(0, 500), createdBy,
  ]);
}

export async function listFor(employeeId: number): Promise<AppNotification[]> {
  const rows = await query<{
    id: number; kind: string; title: string; body: string; createdAt: string; isRead: number; fromName: string | null;
  }>(
    `SELECT n.id AS id, n.kind AS kind, n.title AS title, n.body AS body, n.created_at AS createdAt,
            (n.read_at IS NOT NULL) AS isRead, e.full_name AS fromName
     FROM notifications n LEFT JOIN employees e ON e.id = n.created_by
     WHERE n.employee_id = ?
     ORDER BY n.id DESC LIMIT 100`,
    [employeeId],
  );
  return rows.map((r) => ({
    id: r.id, kind: r.kind, title: r.title, body: r.body, createdAt: r.createdAt, read: Boolean(r.isRead), fromName: r.fromName,
  }));
}

export async function countUnread(employeeId: number): Promise<number> {
  const rows = await query<{ n: number }>("SELECT COUNT(*) AS n FROM notifications WHERE employee_id = ? AND read_at IS NULL", [employeeId]);
  return Number(rows[0]?.n ?? 0);
}

export async function markRead(id: number, employeeId: number): Promise<void> {
  await run("UPDATE notifications SET read_at = NOW() WHERE id = ? AND employee_id = ? AND read_at IS NULL", [id, employeeId]);
}

export async function markAllRead(employeeId: number): Promise<void> {
  await run("UPDATE notifications SET read_at = NOW() WHERE employee_id = ? AND read_at IS NULL", [employeeId]);
}

export const dutiesByIds = (ids: number[]): Promise<DutyRow[]> =>
  ids.length === 0 ? Promise.resolve([]) : query<DutyRow>(`${DUTY_SELECT} WHERE a.id IN (?)`, [ids]);

// Duties that start in the window (fromSec, toSec] on a date, and really happen that day.
export const dutiesStartingBetween = (date: string, weekday: number, fromSec: number, toSec: number): Promise<DutyRow[]> =>
  query<DutyRow>(
    `${DUTY_SELECT}
     WHERE sl.day_of_week = ? AND TIME_TO_SEC(sl.start_time) > ? AND TIME_TO_SEC(sl.start_time) <= ?
       AND ${ACTIVE_ON} AND ${NOT_CANCELLED}
     ORDER BY sl.start_time`,
    [weekday, fromSec, toSec, date, date, date],
  );

export async function substitutesOn(date: string, ids: number[]): Promise<{ assignmentId: number; substituteId: number }[]> {
  if (ids.length === 0) return [];
  return query<{ assignmentId: number; substituteId: number }>(
    "SELECT assignment_id AS assignmentId, substitute_employee_id AS substituteId FROM substitutions WHERE duty_date = ? AND assignment_id IN (?)",
    [date, ids],
  );
}

export async function openRequestsOn(date: string, ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const rows = await query<{ assignmentId: number }>(
    "SELECT assignment_id AS assignmentId FROM substitution_requests WHERE duty_date = ? AND status = 'open' AND assignment_id IN (?)",
    [date, ids],
  );
  return rows.map((r) => r.assignmentId);
}

// Writes the reminder in the log first. Returns false when it was already sent.
export async function claimReminder(assignmentId: number, date: string): Promise<boolean> {
  const result = await run("INSERT IGNORE INTO reminder_log (assignment_id, duty_date) VALUES (?, ?)", [assignmentId, date]);
  return result.affectedRows > 0;
}

export async function clearReminderLog(date: string): Promise<void> {
  await run("DELETE FROM reminder_log WHERE duty_date = ?", [date]);
}
