import { query, run } from "../../db/pool.js";
import type { AttendanceRow, AttendanceStatus, DutyRow, SubStatus, SubstitutionSummary } from "../../shared/types.js";
import { ACTIVE_ON, DUTY_COLUMNS, DUTY_FROM, DUTY_SELECT, NOT_CANCELLED, toDuty } from "../duties/duties.repo.js";

export async function cardDuties(stages: number[] | "all", day: number, date: string): Promise<DutyRow[]> {
  if (stages !== "all" && stages.length === 0) return [];
  const stageSql = stages === "all" ? "" : " AND sl.stage_id IN (?)";
  const params: unknown[] = stages === "all" ? [day, date, date, date] : [day, date, date, date, stages];
  return query<DutyRow>(
    `${DUTY_SELECT} WHERE sl.day_of_week = ? AND ${ACTIVE_ON} AND ${NOT_CANCELLED}${stageSql} ORDER BY sl.start_time, a.id`,
    params,
  );
}

export const marksOn = (ids: number[], date: string): Promise<{ assignmentId: number; status: string }[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : query<{ assignmentId: number; status: string }>(
        "SELECT assignment_id AS assignmentId, status FROM attendance_records WHERE duty_date = ? AND assignment_id IN (?)",
        [date, ids],
      );

export const substitutionsOn = (
  ids: number[],
  date: string,
): Promise<{ id: number; assignmentId: number; substituteId: number; status: SubStatus }[]> =>
  ids.length === 0
    ? Promise.resolve([])
    : query<{ id: number; assignmentId: number; substituteId: number; status: SubStatus }>(
        `SELECT id, assignment_id AS assignmentId, substitute_employee_id AS substituteId, status
         FROM substitutions WHERE duty_date = ? AND assignment_id IN (?)`,
        [date, ids],
      );

export async function hasSubstitution(assignmentId: number, date: string): Promise<boolean> {
  const rows = await query<{ n: number }>("SELECT COUNT(*) AS n FROM substitutions WHERE assignment_id = ? AND duty_date = ?", [assignmentId, date]);
  return Number(rows[0]?.n ?? 0) > 0;
}

// One mark per duty per date: marking again replaces the old mark.
export async function upsertMark(assignmentId: number, date: string, status: AttendanceStatus, markedBy: number): Promise<void> {
  await run(
    `INSERT INTO attendance_records (assignment_id, duty_date, status, marked_by, marked_at)
     VALUES (?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE status = VALUES(status), marked_by = VALUES(marked_by), marked_at = NOW()`,
    [assignmentId, date, status, markedBy],
  );
}

export async function substitutionStage(id: number): Promise<{ stageId: number; assignmentId: number } | undefined> {
  return (
    await query<{ stageId: number; assignmentId: number }>(
      `SELECT sl.stage_id AS stageId, a.id AS assignmentId
       FROM substitutions b JOIN assignments a ON a.id = b.assignment_id JOIN duty_slots sl ON sl.id = a.slot_id
       WHERE b.id = ?`,
      [id],
    )
  )[0];
}

export async function setSubstituteStatus(id: number, status: AttendanceStatus): Promise<void> {
  await run("UPDATE substitutions SET status = ? WHERE id = ?", [status, id]);
}

interface HistoryRow extends DutyRow {
  recordId: number;
  date: string;
  recordStatus: AttendanceStatus;
}
interface SubJoin extends DutyRow {
  sid: number;
  sdate: string;
  sstatus: SubStatus;
}
const SUB_COLUMNS = "sb.id AS sid, sb.duty_date AS `sdate`, sb.status AS sstatus";

// A person's history: their own marked duties, duties covered by someone else (excused), and duties they covered.
export async function historyOf(employeeId: number): Promise<AttendanceRow[]> {
  const own = await query<HistoryRow>(
    `SELECT ${DUTY_COLUMNS}, r.id AS recordId, r.duty_date AS \`date\`, r.status AS recordStatus
     ${DUTY_FROM} JOIN attendance_records r ON r.assignment_id = a.id
     WHERE a.employee_id = ? AND r.status IN ('present', 'late', 'absent')`,
    [employeeId],
  );
  const excused = await query<SubJoin>(
    `SELECT ${DUTY_COLUMNS}, ${SUB_COLUMNS} ${DUTY_FROM} JOIN substitutions sb ON sb.assignment_id = a.id WHERE a.employee_id = ?`,
    [employeeId],
  );
  const covered = await query<SubJoin>(
    `SELECT ${DUTY_COLUMNS}, ${SUB_COLUMNS} ${DUTY_FROM} JOIN substitutions sb ON sb.assignment_id = a.id
     WHERE sb.substitute_employee_id = ? AND sb.status IN ('present', 'late', 'absent')`,
    [employeeId],
  );
  const rows: AttendanceRow[] = [
    ...own.map((r): AttendanceRow => ({ id: `own-${r.recordId}`, date: r.date, status: r.recordStatus, kind: "own", duty: toDuty(r) })),
    ...excused.map((r): AttendanceRow => ({ id: `excused-${r.sid}`, date: r.sdate, status: "excused", kind: "excused", duty: toDuty(r) })),
    ...covered.map((r): AttendanceRow => ({
      id: `substitute-${r.sid}`, date: r.sdate, status: r.sstatus as AttendanceStatus, kind: "substitute", duty: toDuty(r),
    })),
  ];
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.duty.start.localeCompare(b.duty.start));
}

export async function summaryOf(employeeId: number): Promise<SubstitutionSummary> {
  const row = (
    await query<{ covered: number; excused: number }>(
      `SELECT (SELECT COUNT(*) FROM substitutions WHERE substitute_employee_id = ?) AS covered,
              (SELECT COUNT(*) FROM substitutions sb JOIN assignments a ON a.id = sb.assignment_id WHERE a.employee_id = ?) AS excused`,
      [employeeId, employeeId],
    )
  )[0];
  return { covered: Number(row?.covered ?? 0), excused: Number(row?.excused ?? 0) };
}
