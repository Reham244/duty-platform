import { withTransaction } from "../../db/pool.js";
import { can, inScope, requireScope } from "../../shared/access.js";
import { isDate, todayIso, weekdayOf } from "../../shared/dates.js";
import { badRequest, forbidden, notFound } from "../../shared/errors.js";
import type { AuthUser, Candidate, DutyRow, NeedRow, SubRow, SubstituteDuty, SubstitutionRequest } from "../../shared/types.js";
import { hasSubstitution } from "../attendance/attendance.repo.js";
import { canAssign } from "../duties/assignRule.js";
import { dutiesOf, findDuty, findDutyOn, listDutyTypes, toDuty } from "../duties/duties.repo.js";
import { listAuthUsers, personMap } from "../employees/employees.repo.js";
import { assertMayView } from "../employees/employees.service.js";
import { audit } from "../logs/logs.service.js";
import { createNotification } from "../notifications/notifications.service.js";
import { resolveStages } from "../stages/stages.repo.js";
import {
  cancelRequestRow, candidateRows, deleteMark, markRequestCovered, needsRows, requestById, requestRecipients, requestsOf,
  requestStatus, substituteDutiesOf, substitutionsOnDate, upsertRequest, upsertSubstitution,
} from "./substitutions.repo.js";
import type { SubRaw } from "./substitutions.repo.js";

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

async function describe(duty: DutyRow): Promise<string> {
  const types = await listDutyTypes();
  return `${types.find((t) => t.code === duty.type)?.name ?? duty.type} at ${duty.place} (${duty.stage}), ${duty.start} to ${duty.end}`;
}

// ---------- Requests ----------
// A request is for one duty on one date. The employee asks for themselves, or a supervisor asks for them.
export async function requestSubstitution(actor: AuthUser, dutyIds: number[], date: string, reason: string): Promise<void> {
  if (!isDate(date)) throw badRequest("Choose a date.");
  if (date < todayIso()) throw badRequest("You can only request a substitution for today or a later date.");
  if (dutyIds.length === 0) throw badRequest("Choose at least one duty.");

  const duties: DutyRow[] = [];
  for (const id of dutyIds) {
    const any = await findDuty(id);
    if (!any) throw notFound("Duty not found.");
    if (any.day !== weekdayOf(date)) throw badRequest(`${date} is not a ${dayNames[any.day] ?? "?"}, the day of that duty.`);
    const duty = await findDutyOn(id, date, weekdayOf(date));
    if (!duty) throw badRequest("This duty does not happen on that date: it has ended or the day is cancelled.");
    duties.push(duty);
  }
  const employeeId = duties[0]?.userId;
  if (employeeId === undefined || duties.some((d) => d.userId !== employeeId)) {
    throw badRequest("A request must be for one employee's duties.");
  }

  // Their own duties: they need request_substitution. Someone else's: the manage permission and the stage.
  if (employeeId === actor.id) {
    if (!can(actor, "request_substitution")) throw forbidden("You are not allowed to request a substitution.");
  } else {
    const scope = requireScope(actor, "manage_substitutions", "You can only request a substitution for your own duties.");
    if (duties.some((d) => !inScope(scope, d.stageId))) throw forbidden("A duty is in another stage.");
  }

  let created = 0;
  await withTransaction(async (tx) => {
    for (const d of duties) {
      const existing = await requestStatus(d.id, date);
      if (existing && existing !== "cancelled") continue; // already requested or covered
      await upsertRequest(tx, d.id, date, actor.id, reason);
      created += 1;
    }
  });
  if (created === 0) throw badRequest("These duties already have a request.");

  const who = (await personMap()).get(employeeId);
  const what = (await Promise.all(duties.map(describe))).join("; ");
  const recipients = await requestRecipients([...new Set(duties.map((d) => d.stageId))]);
  for (const id of recipients) {
    if (id === actor.id) continue; // the person who pressed the button already knows
    await createNotification(id, "substitution-request", "Substitution requested", `${who?.fullName ?? "An employee"} needs a substitute on ${date}: ${what}.`, actor.id);
  }
  if (actor.id !== employeeId) {
    await createNotification(employeeId, "substitution-request", "A substitution was requested for you", `${date}: ${what}.`, actor.id);
  }
  audit(actor, "substitution.request", `Substitution requested for ${who?.fullName ?? "an employee"} on ${date} (${duties.length} ${duties.length === 1 ? "duty" : "duties"})`, {
    dutyIds, date,
  });
}

// All the duties of an employee on a day (the supervisor's request box).
export async function requestForDay(actor: AuthUser, employeeId: number, date: string, reason: string): Promise<void> {
  if (!isDate(date)) throw badRequest("Choose a date.");
  const ids = (await dutiesOf(employeeId, todayIso())).filter((d) => d.day === weekdayOf(date)).map((d) => d.id);
  if (ids.length === 0) throw badRequest("This employee has no duty on that day.");
  await requestSubstitution(actor, ids, date, reason);
}

export async function cancelRequest(actor: AuthUser, requestId: number): Promise<void> {
  const row = await requestById(requestId);
  if (!row) throw notFound("Request not found.");
  if (row.employeeId !== actor.id) requireScope(actor, "manage_substitutions", "You can only cancel your own request.");
  if (await hasSubstitution(row.assignmentId, row.date)) throw badRequest("A substitute is already assigned. Ask the supervisor to change it.");
  if (row.status === "cancelled") return;
  await withTransaction((tx) => cancelRequestRow(tx, requestId));
  audit(actor, "substitution.cancel", `Cancelled substitution request #${requestId}`, { requestId });
}

export async function myRequests(actor: AuthUser, employeeId: number): Promise<SubstitutionRequest[]> {
  await assertMayView(actor, employeeId);
  return (await requestsOf(employeeId)).map((r) => ({
    id: r.rid, dutyId: r.id, date: r.rdate, reason: r.rreason ?? "", status: r.rstatus, createdAt: r.rcreated,
    duty: toDuty(r), substituteName: r.substituteName,
  }));
}

// ---------- The supervisor's side ----------
export async function needs(actor: AuthUser, date: string, stageRequested: string): Promise<NeedRow[]> {
  const scope = requireScope(actor, "manage_substitutions", "You are not allowed to manage substitutions.");
  if (!isDate(date)) throw badRequest("Choose a date.");
  const stages = await resolveStages(scope, stageRequested);
  const people = await personMap();
  const out: NeedRow[] = [];
  for (const r of await needsRows(date, stages)) {
    const person = people.get(r.userId);
    if (!person) continue;
    out.push({ report: { id: r.rid, userId: r.userId, date, message: r.rreason ?? "", status: "open" }, person, duty: toDuty(r) });
  }
  return out;
}

// Free employees the person may assign (hierarchy and stage rules), fewest substitutions first.
export async function candidates(actor: AuthUser, dutyId: number, date: string): Promise<Candidate[]> {
  const scope = requireScope(actor, "manage_substitutions", "You are not allowed to manage substitutions.");
  if (!isDate(date)) throw badRequest("Choose a date.");
  const duty = await findDutyOn(dutyId, date, weekdayOf(date));
  if (!duty) throw notFound("This duty does not happen on that date.");
  if (!inScope(scope, duty.stageId)) throw forbidden("This duty is in another stage.");

  const free = await candidateRows(duty.userId, duty.day, duty.start, duty.end, date);
  const everyone = new Map((await listAuthUsers()).map((u) => [u.id, u] as const));
  const people = await personMap();
  const out: Candidate[] = [];
  for (const row of free) {
    const employee = everyone.get(row.id);
    const person = people.get(row.id);
    if (!employee || !person) continue;
    if (!canAssign(actor, employee, duty.stageId).ok) continue;
    out.push({ person, count: Number(row.count) });
  }
  return out;
}

export async function addSubstitution(actor: AuthUser, dutyId: number, date: string, substituteId: number, reason: string): Promise<void> {
  const free = await candidates(actor, dutyId, date); // checks the permission, the stage and the date
  if (!free.some((c) => c.person.id === substituteId)) throw badRequest("This employee is not free at that time, or you may not assign them.");
  const duty = await findDutyOn(dutyId, date, weekdayOf(date));
  if (!duty) throw notFound("This duty does not happen on that date.");

  await withTransaction(async (tx) => {
    await deleteMark(tx, dutyId, date); // the original employee is excused, so their mark goes
    await upsertSubstitution(tx, dutyId, date, substituteId, actor.id, reason);
    await markRequestCovered(tx, dutyId, date);
  });

  const people = await personMap();
  const what = `${await describe(duty)}, ${date}`;
  await createNotification(substituteId, "substitution", "You were asked to substitute", `${what}. You are covering for ${people.get(duty.userId)?.fullName ?? "a colleague"}.`, actor.id);
  await createNotification(duty.userId, "excused", "Your duty is covered", `${what}. ${people.get(substituteId)?.fullName ?? "A colleague"} will cover it, and you are excused.`, actor.id);
  audit(actor, "substitution.add", `Added ${people.get(substituteId)?.fullName ?? "an employee"} as substitute for ${people.get(duty.userId)?.fullName ?? "an employee"} (${duty.type} at ${duty.place}, ${duty.stage}) on ${date}`, {
    dutyId, date, substituteId,
  });
}

const toSubRow = (r: SubRaw, people: Map<number, { id: number; fullName: string; role: string; subject?: string }>): SubRow | undefined => {
  const original = people.get(r.userId);
  const substitute = people.get(r.substituteId);
  if (!original || !substitute) return undefined;
  return {
    substitution: { id: r.sid, dutyId: r.id, date: r.sdate, substituteId: r.substituteId, reason: r.sreason ?? "", status: r.sstatus },
    duty: toDuty(r),
    original,
    substitute,
  };
};

export async function listOn(actor: AuthUser, date: string, stageRequested: string): Promise<SubRow[]> {
  const scope = requireScope(actor, "manage_substitutions", "You are not allowed to manage substitutions.");
  if (!isDate(date)) throw badRequest("Choose a date.");
  const stages = await resolveStages(scope, stageRequested);
  const people = await personMap();
  const out: SubRow[] = [];
  for (const r of await substitutionsOnDate(date, stages)) {
    const row = toSubRow(r, people);
    if (row) out.push(row);
  }
  return out;
}

export async function mySubstituteDuties(actor: AuthUser, employeeId: number): Promise<SubstituteDuty[]> {
  await assertMayView(actor, employeeId);
  return (await substituteDutiesOf(employeeId)).map((r) => ({
    substitution: { id: r.sid, dutyId: r.id, date: r.sdate, substituteId: r.substituteId, reason: r.sreason ?? "", status: r.sstatus },
    duty: toDuty(r),
  }));
}
