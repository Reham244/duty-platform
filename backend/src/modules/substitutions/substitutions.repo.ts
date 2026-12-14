import { query } from "../../db/pool.js";
import type { Db } from "../../db/pool.js";
import type { DutyRow, SubStatus } from "../../shared/types.js";
import { DUTY_COLUMNS, DUTY_FROM } from "../duties/duties.repo.js";

export interface RequestRow extends DutyRow {
  rid: number;
  rdate: string;
  rreason: string | null;
  rstatus: "open" | "covered";
  rcreated: string;
  substituteName: string | null;
}

// The requests of an employee (the last 14 days and the future), cancelled ones left out.
export const requestsOf = (employeeId: number): Promise<RequestRow[]> =>
  query<RequestRow>(
    `SELECT ${DUTY_COLUMNS}, q.id AS rid, q.duty_date AS \`rdate\`, q.reason AS rreason,
            CASE WHEN sb.id IS NOT NULL THEN 'covered' ELSE q.status END AS rstatus,
            q.created_at AS rcreated, su.full_name AS substituteName
     ${DUTY_FROM}
     JOIN substitution_requests q ON q.assignment_id = a.id
     LEFT JOIN substitutions sb ON sb.assignment_id = a.id AND sb.duty_date = q.duty_date
     LEFT JOIN employees su ON su.id = sb.substitute_employee_id
     WHERE a.employee_id = ? AND q.status <> 'cancelled' AND q.duty_date >= DATE_SUB(CURDATE(), INTERVAL 14 DAY)
     ORDER BY q.duty_date DESC, sl.start_time`,
    [employeeId],
  );

export async function requestById(id: number): Promise<{ assignmentId: number; date: string; employeeId: number; status: string } | undefined> {
  return (
    await query<{ assignmentId: number; date: string; employeeId: number; status: string }>(
      `SELECT q.assignment_id AS assignmentId, q.duty_date AS \`date\`, a.employee_id AS employeeId, q.status AS status
       FROM substitution_requests q JOIN assignments a ON a.id = q.assignment_id WHERE q.id = ?`,
      [id],
    )
  )[0];
}

export async function requestStatus(assignmentId: number, date: string): Promise<string | undefined> {
  return (
    await query<{ status: string }>("SELECT status FROM substitution_requests WHERE assignment_id = ? AND duty_date = ?", [assignmentId, date])
  )[0]?.status;
}

// A cancelled request can be made again. A request that exists is never duplicated.
export async function upsertRequest(db: Db, assignmentId: number, date: string, requestedBy: number, reason: string): Promise<void> {
  await db.run(
    `INSERT INTO substitution_requests (assignment_id, duty_date, requested_by, reason, status)
     VALUES (?, ?, ?, ?, 'open')
     ON DUPLICATE KEY UPDATE requested_by = VALUES(requested_by), reason = VALUES(reason), status = 'open', created_at = NOW()`,
    [assignmentId, date, requestedBy, reason.slice(0, 250)],
  );
}

export async function cancelRequestRow(db: Db, id: number): Promise<void> {
  await db.run("UPDATE substitution_requests SET status = 'cancelled' WHERE id = ?", [id]);
}

export interface NeedRaw extends DutyRow {
  rid: number;
  rreason: string | null;
}

// Duties with an open request on a date and no substitute yet.
export async function needsRows(date: string, stages: number[] | "all"): Promise<NeedRaw[]> {
  if (stages !== "all" && stages.length === 0) return [];
  const stageSql = stages === "all" ? "" : " AND sl.stage_id IN (?)";
  const params: unknown[] = stages === "all" ? [date, date] : [date, date, stages];
  return query<NeedRaw>(
    `SELECT ${DUTY_COLUMNS}, q.id AS rid, q.reason AS rreason
     ${DUTY_FROM}
     JOIN substitution_requests q ON q.assignment_id = a.id AND q.duty_date = ?
     WHERE q.status = 'open'
       AND NOT EXISTS (SELECT 1 FROM substitutions b WHERE b.assignment_id = a.id AND b.duty_date = ?)${stageSql}
     ORDER BY sl.start_time`,
    params,
  );
}

// Active employees who are free at that time: no overlapping duty, no overlapping cover, no open request that day.
// The rule "may the person assign them" is applied afterwards, in the service.
export const candidateRows = (ownerId: number, weekday: number, start: string, end: string, date: string): Promise<{ id: number; count: number }[]> =>
  query<{ id: number; count: number }>(
    `SELECT e.id AS id,
            (SELECT COUNT(*) FROM substitutions c WHERE c.substitute_employee_id = e.id) AS count
     FROM employees e
     WHERE e.is_active = TRUE AND e.id <> ?
       AND NOT EXISTS (SELECT 1 FROM assignments a2 JOIN duty_slots s2 ON s2.id = a2.slot_id
                       WHERE a2.employee_id = e.id AND s2.day_of_week = ? AND s2.start_time < ? AND ? < s2.end_time
                         AND a2.valid_from <= ? AND (a2.valid_to IS NULL OR a2.valid_to >= ?))
       AND NOT EXISTS (SELECT 1 FROM substitutions b JOIN assignments a3 ON a3.id = b.assignment_id
                       JOIN duty_slots s3 ON s3.id = a3.slot_id
                       WHERE b.substitute_employee_id = e.id AND b.duty_date = ? AND s3.start_time < ? AND ? < s3.end_time)
       AND NOT EXISTS (SELECT 1 FROM substitution_requests rq JOIN assignments ra ON ra.id = rq.assignment_id
                       WHERE ra.employee_id = e.id AND rq.duty_date = ? AND rq.status = 'open')
     ORDER BY count, e.full_name`,
    [ownerId, weekday, end, start, date, date, date, end, start, date],
  );

export async function deleteMark(db: Db, assignmentId: number, date: string): Promise<void> {
  await db.run("DELETE FROM attendance_records WHERE assignment_id = ? AND duty_date = ?", [assignmentId, date]);
}

export async function upsertSubstitution(db: Db, assignmentId: number, date: string, substituteId: number, addedBy: number, reason: string): Promise<void> {
  await db.run(
    `INSERT INTO substitutions (assignment_id, duty_date, substitute_employee_id, added_by, reason, status)
     VALUES (?, ?, ?, ?, ?, 'unmarked')
     ON DUPLICATE KEY UPDATE substitute_employee_id = VALUES(substitute_employee_id), added_by = VALUES(added_by),
                             reason = VALUES(reason), status = 'unmarked'`,
    [assignmentId, date, substituteId, addedBy, reason.slice(0, 250)],
  );
}

export async function markRequestCovered(db: Db, assignmentId: number, date: string): Promise<void> {
  await db.run("UPDATE substitution_requests SET status = 'covered' WHERE assignment_id = ? AND duty_date = ? AND status = 'open'", [
    assignmentId, date,
  ]);
}

export interface SubRaw extends DutyRow {
  sid: number;
  sdate: string;
  substituteId: number;
  sreason: string | null;
  sstatus: SubStatus;
}

const SUB_COLUMNS =
  "sb.id AS sid, sb.duty_date AS `sdate`, sb.substitute_employee_id AS substituteId, sb.reason AS sreason, sb.status AS sstatus";

export async function substitutionsOnDate(date: string, stages: number[] | "all"): Promise<SubRaw[]> {
  if (stages !== "all" && stages.length === 0) return [];
  const stageSql = stages === "all" ? "" : " AND sl.stage_id IN (?)";
  const params: unknown[] = stages === "all" ? [date] : [date, stages];
  return query<SubRaw>(
    `SELECT ${DUTY_COLUMNS}, ${SUB_COLUMNS} ${DUTY_FROM} JOIN substitutions sb ON sb.assignment_id = a.id
     WHERE sb.duty_date = ?${stageSql} ORDER BY sl.start_time`,
    params,
  );
}

// Upcoming duties an employee was asked to cover.
export const substituteDutiesOf = (employeeId: number): Promise<SubRaw[]> =>
  query<SubRaw>(
    `SELECT ${DUTY_COLUMNS}, ${SUB_COLUMNS} ${DUTY_FROM} JOIN substitutions sb ON sb.assignment_id = a.id
     WHERE sb.substitute_employee_id = ? AND sb.duty_date >= CURDATE() ORDER BY sb.duty_date, sl.start_time`,
    [employeeId],
  );

// Who is told about a new request: everyone who can manage substitutions for all stages,
// and those who can for the affected stages. Permission based, not role based.
export async function requestRecipients(stageIds: number[]): Promise<number[]> {
  const rows = await query<{ id: number }>(
    `SELECT DISTINCT p.employee_id AS id FROM v_employee_permissions p WHERE p.permission_code = 'manage_substitutions_all'
     UNION
     SELECT DISTINCT p.employee_id FROM v_employee_permissions p
       JOIN v_employee_stages es ON es.employee_id = p.employee_id
      WHERE p.permission_code = 'manage_substitutions_stage' AND es.stage_id IN (?)`,
    [stageIds],
  );
  return rows.map((r) => r.id);
}
