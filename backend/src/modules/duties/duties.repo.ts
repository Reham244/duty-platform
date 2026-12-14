import { query, run } from "../../db/pool.js";
import type { Db } from "../../db/pool.js";
import type { Duty, DutyRow, DutyTypeInfo } from "../../shared/types.js";

// One duty = an assignment (an employee on a slot) joined with its slot, stage, type and place.
// These pieces of SQL are shared, so a duty looks the same everywhere.
export const DUTY_COLUMNS = `
  a.id AS id, a.employee_id AS userId, s.id AS stageId, s.name AS stage, t.code AS type, ar.name AS place,
  sl.day_of_week AS day, TIME_FORMAT(sl.start_time, '%H:%i') AS \`start\`, TIME_FORMAT(sl.end_time, '%H:%i') AS \`end\``;

export const DUTY_FROM = `
  FROM assignments a
  JOIN duty_slots sl ON sl.id = a.slot_id
  JOIN stages s ON s.id = sl.stage_id
  JOIN duty_types t ON t.id = sl.duty_type_id
  JOIN areas ar ON ar.id = sl.area_id`;

export const DUTY_SELECT = `SELECT ${DUTY_COLUMNS} ${DUTY_FROM}`;

// The duty is in force on a date (two ? : the date twice).
export const ACTIVE_ON = "a.valid_from <= ? AND (a.valid_to IS NULL OR a.valid_to >= ?)";
// The duty has not ended before a date (one ?).
export const STILL_RUNNING = "(a.valid_to IS NULL OR a.valid_to >= ?)";
// No exception (holiday) cancels the duties of that day for its stage (one ?: the date).
export const NOT_CANCELLED =
  "NOT EXISTS (SELECT 1 FROM duty_exceptions x WHERE x.day_date = ? AND (x.stage_id IS NULL OR x.stage_id = sl.stage_id))";

export const toDuty = (r: DutyRow): Duty => ({
  id: r.id, userId: r.userId, stage: r.stage, type: r.type, place: r.place, day: r.day, start: r.start, end: r.end,
});

export async function findDuty(id: number): Promise<DutyRow | undefined> {
  return (await query<DutyRow>(DUTY_SELECT + " WHERE a.id = ?", [id]))[0];
}

// The duty, only if it really happens on that date: right weekday, in force, not cancelled.
export async function findDutyOn(id: number, date: string, weekday: number): Promise<DutyRow | undefined> {
  return (
    await query<DutyRow>(
      `${DUTY_SELECT} WHERE a.id = ? AND sl.day_of_week = ? AND ${ACTIVE_ON} AND ${NOT_CANCELLED}`,
      [id, weekday, date, date, date],
    )
  )[0];
}

export const dutiesOf = (employeeId: number, today: string): Promise<DutyRow[]> =>
  query<DutyRow>(`${DUTY_SELECT} WHERE a.employee_id = ? AND ${STILL_RUNNING} ORDER BY sl.day_of_week, sl.start_time`, [employeeId, today]);

export async function scheduleOf(stages: number[] | "all", today: string): Promise<DutyRow[]> {
  if (stages !== "all" && stages.length === 0) return [];
  const stageSql = stages === "all" ? "" : " AND sl.stage_id IN (?)";
  const params: unknown[] = stages === "all" ? [today] : [today, stages];
  return query<DutyRow>(`${DUTY_SELECT} WHERE ${STILL_RUNNING}${stageSql} ORDER BY sl.day_of_week, sl.start_time, a.id`, params);
}

// The first duty of the employee that overlaps the given time on that weekday.
export async function findOverlap(employeeId: number, day: number, start: string, end: string, today: string): Promise<DutyRow | undefined> {
  return (
    await query<DutyRow>(
      `${DUTY_SELECT} WHERE a.employee_id = ? AND sl.day_of_week = ? AND sl.start_time < ? AND ? < sl.end_time
         AND ${STILL_RUNNING} LIMIT 1`,
      [employeeId, day, end, start, today],
    )
  )[0];
}

export async function dutyTypeByCode(code: string): Promise<{ id: number; code: string } | undefined> {
  return (await query<{ id: number; code: string }>("SELECT id, code FROM duty_types WHERE code = ?", [code]))[0];
}

export const listDutyTypes = (): Promise<DutyTypeInfo[]> =>
  query<DutyTypeInfo>("SELECT code, name, colour, CAST(weight AS DOUBLE) AS weight FROM duty_types ORDER BY id");

export async function dutyTypeCounts(): Promise<Record<string, number>> {
  const rows = await query<{ code: string; n: number }>(
    `SELECT t.code AS code, COUNT(a.id) AS n
     FROM duty_types t
     LEFT JOIN duty_slots sl ON sl.duty_type_id = t.id
     LEFT JOIN assignments a ON a.slot_id = sl.id
     GROUP BY t.code`,
  );
  const out: Record<string, number> = {};
  for (const r of rows) out[r.code] = Number(r.n);
  return out;
}

export async function insertDutyType(code: string, name: string, colour: string, weight: number): Promise<void> {
  await run("INSERT INTO duty_types (code, name, colour, weight) VALUES (?, ?, ?, ?)", [code, name, colour, weight]);
}

export async function dutyTypeExists(code: string, name: string): Promise<boolean> {
  const rows = await query<{ n: number }>("SELECT COUNT(*) AS n FROM duty_types WHERE code = ? OR name = ?", [code, name]);
  return Number(rows[0]?.n ?? 0) > 0;
}

async function ensureArea(tx: Db, name: string): Promise<number> {
  const found = (await tx.query<{ id: number }>("SELECT id FROM areas WHERE name = ?", [name]))[0];
  if (found) return found.id;
  return (await tx.run("INSERT INTO areas (name) VALUES (?)", [name])).insertId;
}

// Slots are shared: two employees on the same place and time share one slot.
export async function ensureSlot(tx: Db, stageId: number, typeId: number, place: string, day: number, start: string, end: string): Promise<number> {
  const areaId = await ensureArea(tx, place);
  const found = (
    await tx.query<{ id: number }>(
      `SELECT id FROM duty_slots WHERE stage_id = ? AND duty_type_id = ? AND area_id = ? AND day_of_week = ?
         AND start_time = ? AND end_time = ?`,
      [stageId, typeId, areaId, day, start, end],
    )
  )[0];
  if (found) return found.id;
  return (
    await tx.run(
      "INSERT INTO duty_slots (stage_id, duty_type_id, area_id, day_of_week, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)",
      [stageId, typeId, areaId, day, start, end],
    )
  ).insertId;
}

export async function insertAssignment(tx: Db, slotId: number, employeeId: number, assignedBy: number): Promise<number> {
  return (
    await tx.run("INSERT INTO assignments (slot_id, employee_id, assigned_by, valid_from) VALUES (?, ?, ?, CURDATE())", [
      slotId, employeeId, assignedBy,
    ])
  ).insertId;
}

// How many attendance marks and substitutions point to this duty.
export async function historyCount(assignmentId: number): Promise<number> {
  const rows = await query<{ n: number }>(
    `SELECT (SELECT COUNT(*) FROM attendance_records WHERE assignment_id = ?)
          + (SELECT COUNT(*) FROM substitutions WHERE assignment_id = ?) AS n`,
    [assignmentId, assignmentId],
  );
  return Number(rows[0]?.n ?? 0);
}

export async function deleteAssignment(id: number): Promise<void> {
  await run("DELETE FROM assignments WHERE id = ?", [id]);
}

export async function validFromOf(id: number): Promise<string | undefined> {
  return (await query<{ d: string }>("SELECT valid_from AS d FROM assignments WHERE id = ?", [id]))[0]?.d;
}

export async function endAssignment(id: number, lastDay: string): Promise<void> {
  await run("UPDATE assignments SET valid_to = ? WHERE id = ?", [lastDay, id]);
}
