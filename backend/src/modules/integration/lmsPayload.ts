import { badRequest } from "../../shared/errors.js";

// What the main LMS sends. The Duty module receives it; it never reads the LMS itself.
export interface SyncStage { externalId: string; name: string; active: boolean }
export interface SyncCourse { externalId: string; code: string; name: string; subject: string | null; stageExternalId: string; active: boolean }
export interface SyncEmployee {
  externalId: string;
  code: string;
  fullName: string;
  email: string;
  jobTitle: string | null;
  department: string | null;
  subject: string | null;
  lmsRole: string | null;
  active: boolean;
  courseExternalIds: string[] | null; // null = do not change the course links
}
export interface SyncPayload { stages: SyncStage[]; courses: SyncCourse[]; employees: SyncEmployee[] }
export interface SyncResult { stages: number; courses: number; employeesCreated: number; employeesUpdated: number; warnings: string[] }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const optional = (v: unknown): string | null => str(v) || null;
const flag = (v: unknown): boolean => (typeof v === "boolean" ? v : true);
const objects = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : []);

// Checks what arrived and turns it into clean data. A bad payload is refused with a list of the first problems.
export function parsePayload(body: unknown): SyncPayload {
  if (!isObject(body)) throw badRequest("Send a JSON object with stages, courses and employees.");
  const problems: string[] = [];

  const stages = objects(body.stages).map((s, i): SyncStage => {
    const out = { externalId: str(s.externalId), name: str(s.name), active: flag(s.active) };
    if (!out.externalId || !out.name) problems.push(`stages[${i}] needs externalId and name`);
    return out;
  });
  const courses = objects(body.courses).map((c, i): SyncCourse => {
    const out = {
      externalId: str(c.externalId), code: str(c.code), name: str(c.name), subject: optional(c.subject),
      stageExternalId: str(c.stageExternalId), active: flag(c.active),
    };
    if (!out.externalId || !out.code || !out.name || !out.stageExternalId) problems.push(`courses[${i}] needs externalId, code, name and stageExternalId`);
    return out;
  });
  const employees = objects(body.employees).map((e, i): SyncEmployee => {
    const out: SyncEmployee = {
      externalId: str(e.externalId), code: str(e.code), fullName: str(e.fullName), email: str(e.email),
      jobTitle: optional(e.jobTitle), department: optional(e.department), subject: optional(e.subject),
      lmsRole: optional(e.lmsRole), active: flag(e.active),
      courseExternalIds: Array.isArray(e.courseExternalIds) ? e.courseExternalIds.map(str).filter(Boolean) : null,
    };
    if (!out.externalId || !out.code || !out.fullName || !out.email) problems.push(`employees[${i}] needs externalId, code, fullName and email`);
    return out;
  });
  if (problems.length > 0) throw badRequest(`The data is not valid: ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? "; ..." : ""}.`);
  return { stages, courses, employees };
}
