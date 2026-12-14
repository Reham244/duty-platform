import { query } from "../../db/pool.js";
import { weekdayOf } from "../../shared/dates.js";
import type { DutyRow, LeaveCheck, LeaveCheckDuty } from "../../shared/types.js";
import { ACTIVE_ON, DUTY_COLUMNS, DUTY_FROM, NOT_CANCELLED } from "../duties/duties.repo.js";

// The HR portal asks: may this employee take leave between two times? Yes when every duty in that time
// has a substitution request (need = requested) or a substitute (need = covered).
export async function leaveCheck(
  employeeId: number,
  employeeName: string,
  date: string,
  from: string,
  to: string,
  need: "requested" | "covered",
): Promise<LeaveCheck> {
  const rows = await query<DutyRow & { reqStatus: string | null; subId: number | null; subName: string | null }>(
    `SELECT ${DUTY_COLUMNS}, q.status AS reqStatus, sb.id AS subId, su.full_name AS subName
     ${DUTY_FROM}
     LEFT JOIN substitution_requests q ON q.assignment_id = a.id AND q.duty_date = ? AND q.status <> 'cancelled'
     LEFT JOIN substitutions sb ON sb.assignment_id = a.id AND sb.duty_date = ?
     LEFT JOIN employees su ON su.id = sb.substitute_employee_id
     WHERE a.employee_id = ? AND sl.day_of_week = ? AND sl.start_time < ? AND ? < sl.end_time
       AND ${ACTIVE_ON} AND ${NOT_CANCELLED}
     ORDER BY sl.start_time`,
    [date, date, employeeId, weekdayOf(date), to + ":00", from + ":00", date, date, date],
  );
  const duties: LeaveCheckDuty[] = rows.map((r) => ({
    dutyId: r.id,
    type: r.type,
    place: r.place,
    stage: r.stage,
    start: r.start,
    end: r.end,
    state: r.subId !== null ? "covered" : r.reqStatus ? "requested" : "none",
    substitute: r.subName,
  }));
  const allowed = duties.every((d) => (need === "covered" ? d.state === "covered" : d.state !== "none"));
  return { allowed, need, teacher: employeeName, date, duties };
}

// The portal may send the internal id, the employee code or the LMS id.
export async function resolveEmployee(value: string): Promise<{ id: number; name: string } | undefined> {
  const rows = /^\d+$/.test(value)
    ? await query<{ id: number; name: string }>("SELECT id, full_name AS name FROM employees WHERE id = ?", [Number(value)])
    : await query<{ id: number; name: string }>("SELECT id, full_name AS name FROM employees WHERE employee_code = ? OR external_id = ?", [value, value]);
  return rows[0];
}
