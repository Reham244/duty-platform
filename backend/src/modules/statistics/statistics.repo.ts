import { query } from "../../db/pool.js";
import type { Coverage, StatRecord, SubStatus } from "../../shared/types.js";

export interface ReportRow {
  id: number;
  date: string;
  day: number;
  stage: string;
  type: string;
  place: string;
  start: string;
  end: string;
  hours: number;
  employeeId: number;
  employeeName: string;
  employeeSubject: string | null;
  status: SubStatus;
  markedBy: string | null;
  substituteId: number | null;
  substituteName: string | null;
  substituteSubject: string | null;
  substituteStatus: SubStatus | null;
  substitutionBy: string | null;
}

const COLUMNS = `
  id, DATE_FORMAT(duty_date, '%Y-%m-%d') AS \`date\`, day_of_week AS day, stage, duty_type AS type, place,
  TIME_FORMAT(start_time, '%H:%i') AS \`start\`, TIME_FORMAT(end_time, '%H:%i') AS \`end\`,
  CAST(hours AS DOUBLE) AS hours, employee_id AS employeeId, employee_name AS employeeName,
  employee_subject AS employeeSubject, status, marked_by AS markedBy, substitute_id AS substituteId,
  substitute_name AS substituteName, substitute_subject AS substituteSubject,
  substitute_status AS substituteStatus, substitution_by AS substitutionBy`;

// One simple read of the reporting table. No joins.
export async function loadRows(stageNames: string[] | "all", from: string, to: string, limit: number): Promise<ReportRow[]> {
  if (stageNames !== "all" && stageNames.length === 0) return [];
  const stageSql = stageNames === "all" ? "" : " AND stage IN (?)";
  const params: unknown[] = stageNames === "all" ? [from, to, limit] : [from, to, stageNames, limit];
  return query<ReportRow>(
    `SELECT ${COLUMNS} FROM stats_daily WHERE duty_date BETWEEN ? AND ?${stageSql} ORDER BY duty_date DESC, start_time LIMIT ?`,
    params,
  );
}

// A row with a substitute is one record for the substitute; otherwise one record for the assigned employee.
export function toRecord(r: ReportRow): StatRecord {
  const common = { date: r.date, stage: r.stage, type: r.type, place: r.place, day: r.day, start: r.start, end: r.end, hours: Number(r.hours) };
  if (r.substituteId === null) {
    return {
      id: `d-${r.id}`, kind: "own", status: r.status, personId: r.employeeId, personName: r.employeeName,
      subject: r.employeeSubject, excusedId: null, excusedName: null, excusedSubject: null, byName: r.markedBy, ...common,
    };
  }
  return {
    id: `d-${r.id}`, kind: "substitute", status: r.substituteStatus ?? "unmarked", personId: r.substituteId,
    personName: r.substituteName ?? "?", subject: r.substituteSubject, excusedId: r.employeeId, excusedName: r.employeeName,
    excusedSubject: r.employeeSubject, byName: r.substitutionBy, ...common,
  };
}

// How many scheduled duties have a mark, and when the table was last updated.
export async function coverageOf(stageNames: string[] | "all", from: string, to: string): Promise<Coverage> {
  const none: Coverage = { expected: 0, recorded: 0, lastSync: null };
  if (stageNames !== "all" && stageNames.length === 0) return none;
  const stageSql = stageNames === "all" ? "" : " AND stage IN (?)";
  const params: unknown[] = stageNames === "all" ? [from, to] : [from, to, stageNames];
  const counts = await query<{ expected: number; recorded: number | null }>(
    `SELECT COUNT(*) AS expected,
            SUM(CASE WHEN substitute_id IS NOT NULL
                     THEN substitute_status IN ('present', 'late', 'absent')
                     ELSE status IN ('present', 'late', 'absent') END) AS recorded
     FROM stats_daily WHERE duty_date BETWEEN ? AND ?${stageSql}`,
    params,
  );
  const sync = await query<{ lastSync: string | null }>("SELECT MAX(synced_at) AS lastSync FROM stats_daily");
  return { expected: Number(counts[0]?.expected ?? 0), recorded: Number(counts[0]?.recorded ?? 0), lastSync: sync[0]?.lastSync ?? null };
}

export async function tableIsEmpty(): Promise<boolean> {
  const rows = await query<{ n: number }>("SELECT COUNT(*) AS n FROM stats_daily");
  return Number(rows[0]?.n ?? 0) === 0;
}
