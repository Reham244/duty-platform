import { run } from "../../db/pool.js";
import { addDays, eachDay, todayIso, weekdayOf } from "../../shared/dates.js";
import { audit, logSystem } from "../logs/logs.service.js";

// The nightly sync copies each day from the live tables into stats_daily, one flat row per duty per day.
// The statistics read only that table, so the dashboard never loads the live tables.

// Step 1 of a day: one row for every duty in force that weekday. Rows that already exist are left alone,
// so a past day stays as it was, even if the schedule changes later.
const CREATE_SQL = `
  INSERT IGNORE INTO stats_daily
    (assignment_id, duty_date, day_of_week, stage, duty_type, place, start_time, end_time, hours,
     employee_id, employee_name, employee_subject, status, synced_at)
  SELECT a.id, ?, sl.day_of_week, s.name, t.code, ar.name, sl.start_time, sl.end_time,
         ROUND(TIME_TO_SEC(TIMEDIFF(sl.end_time, sl.start_time)) / 3600, 2),
         e.id, e.full_name, e.subject, 'unmarked', NOW()
  FROM assignments a
  JOIN duty_slots sl ON sl.id = a.slot_id
  JOIN stages s ON s.id = sl.stage_id
  JOIN duty_types t ON t.id = sl.duty_type_id
  JOIN areas ar ON ar.id = sl.area_id
  JOIN employees e ON e.id = a.employee_id
  WHERE sl.day_of_week = ? AND a.valid_from <= ? AND (a.valid_to IS NULL OR a.valid_to >= ?)
    AND NOT EXISTS (SELECT 1 FROM duty_exceptions x WHERE x.day_date = ? AND (x.stage_id IS NULL OR x.stage_id = sl.stage_id))`;

// Step 2 of a day: copy the marks and the substitutions from the live tables into the day's rows.
const REFRESH_SQL = `
  UPDATE stats_daily d
  LEFT JOIN attendance_records r ON r.assignment_id = d.assignment_id AND r.duty_date = d.duty_date
  LEFT JOIN employees m ON m.id = r.marked_by
  LEFT JOIN substitutions sb ON sb.assignment_id = d.assignment_id AND sb.duty_date = d.duty_date
  LEFT JOIN employees su ON su.id = sb.substitute_employee_id
  LEFT JOIN employees ab ON ab.id = sb.added_by
  SET d.status = CASE WHEN r.status IN ('present', 'late', 'absent') THEN r.status ELSE 'unmarked' END,
      d.marked_by = m.full_name,
      d.marked_at = r.marked_at,
      d.substitute_id = su.id,
      d.substitute_name = su.full_name,
      d.substitute_subject = su.subject,
      d.substitute_status = sb.status,
      d.substitution_by = ab.full_name,
      d.synced_at = NOW()
  WHERE d.duty_date = ?`;

// Returns how many rows were created. create = false only refreshes rows that already exist.
export async function syncStatsDay(date: string, create: boolean): Promise<number> {
  let created = 0;
  if (create) {
    const result = await run(CREATE_SQL, [date, weekdayOf(date), date, date, date]);
    created = result.affectedRows;
  }
  await run(REFRESH_SQL, [date]);
  return created;
}

export async function syncStatsRange(from: string, to: string, create: boolean): Promise<{ days: number; created: number }> {
  let created = 0;
  const days = eachDay(from, to);
  for (const date of days) created += await syncStatsDay(date, create);
  return { days: days.length, created };
}

// The end-of-day routine: build today's rows, then refresh the two days before, to catch marks entered late.
export async function runNightlySync(): Promise<{ days: number; created: number }> {
  const today = todayIso();
  const created = await syncStatsDay(today, true);
  await syncStatsDay(addDays(today, -1), false);
  await syncStatsDay(addDays(today, -2), false);
  logSystem("info", "scheduler", `Statistics sync finished: ${created} duty rows added for ${today}, the last 2 days refreshed`);
  return { days: 3, created };
}

// "Update now" from the screen. With a range it rebuilds that range.
export async function syncNow(actor: { id: number }, from: string, to: string, create: boolean): Promise<{ days: number; created: number }> {
  const result = from ? await syncStatsRange(from, to || todayIso(), create) : await runNightlySync();
  audit(actor, "stats.sync", `Updated the statistics table: ${result.created} duty rows added`, result);
  return result;
}
