import { inScope, requireScope } from "../../shared/access.js";
import { isDate, weekdayOf } from "../../shared/dates.js";
import { badRequest, forbidden, notFound } from "../../shared/errors.js";
import type { AttendanceRow, AttendanceStatus, AuthUser, Card, CardStatus, SubstitutionSummary } from "../../shared/types.js";
import { findDutyOn, toDuty } from "../duties/duties.repo.js";
import { assertMayView } from "../employees/employees.service.js";
import { personMap } from "../employees/employees.repo.js";
import { audit } from "../logs/logs.service.js";
import { openRequestsOn } from "../notifications/notifications.repo.js";
import { resolveStages } from "../stages/stages.repo.js";
import {
  cardDuties, hasSubstitution, historyOf, marksOn, setSubstituteStatus, substitutionsOn, substitutionStage, summaryOf, upsertMark,
} from "./attendance.repo.js";

const STATUSES = ["present", "late", "absent"];
const isStatus = (value: string): value is AttendanceStatus => STATUSES.includes(value);

// One card per duty on a day: who, where, and the mark so far.
export async function cards(actor: AuthUser, stageRequested: string, day: number, date: string): Promise<Card[]> {
  const scope = requireScope(actor, "mark_attendance", "You are not allowed to see attendance cards.");
  if (!isDate(date) || !Number.isInteger(day) || day < 0 || day > 6) throw badRequest("Choose a date.");
  const stages = await resolveStages(scope, stageRequested);
  const duties = await cardDuties(stages, day, date);
  if (duties.length === 0) return [];

  const ids = duties.map((d) => d.id);
  const marks = await marksOn(ids, date);
  const subs = await substitutionsOn(ids, date);
  const requested = await openRequestsOn(date, ids);
  const people = await personMap();

  const out: Card[] = [];
  for (const d of duties) {
    const person = people.get(d.userId);
    if (!person) continue;
    const mark = marks.find((m) => m.assignmentId === d.id);
    const sub = subs.find((s) => s.assignmentId === d.id);
    const status: CardStatus = sub ? "substituted" : mark && isStatus(mark.status) ? mark.status : "unmarked";
    const card: Card = { duty: toDuty(d), person, status, emergency: !sub && requested.includes(d.id) };
    const subPerson = sub ? people.get(sub.substituteId) : undefined;
    if (sub && subPerson) card.substitution = { id: sub.id, person: subPerson, status: sub.status };
    out.push(card);
  }
  return out;
}

export async function markAttendance(actor: AuthUser, dutyId: number, date: string, status: string): Promise<void> {
  const scope = requireScope(actor, "mark_attendance", "You are not allowed to mark attendance.");
  if (!isDate(date)) throw badRequest("Choose a date.");
  if (!isStatus(status)) throw badRequest("Unknown status.");
  const duty = await findDutyOn(dutyId, date, weekdayOf(date));
  if (!duty) throw notFound("This duty does not happen on that date.");
  if (!inScope(scope, duty.stageId)) throw forbidden("This duty is in another stage.");
  if (await hasSubstitution(dutyId, date)) throw badRequest("This duty is covered by a substitute. Mark the substitute instead.");
  await upsertMark(dutyId, date, status, actor.id);
  const person = (await personMap()).get(duty.userId);
  audit(actor, "attendance.mark", `Marked ${person?.fullName ?? `employee ${duty.userId}`} ${status} for ${duty.type} at ${duty.place} (${duty.stage}) on ${date}`, {
    dutyId, date, status,
  });
}

export async function markSubstitute(actor: AuthUser, substitutionId: number, status: string): Promise<void> {
  const scope = requireScope(actor, "mark_attendance", "You are not allowed to mark attendance.");
  if (!isStatus(status)) throw badRequest("Unknown status.");
  const sub = await substitutionStage(substitutionId);
  if (!sub) throw notFound("Substitution not found.");
  if (!inScope(scope, sub.stageId)) throw forbidden("This duty is in another stage.");
  await setSubstituteStatus(substitutionId, status);
  audit(actor, "attendance.mark", `Marked the substitute on substitution #${substitutionId} ${status}`, { substitutionId, status });
}

export async function myAttendance(actor: AuthUser, employeeId: number): Promise<AttendanceRow[]> {
  await assertMayView(actor, employeeId);
  return historyOf(employeeId);
}

export async function mySubstitutionSummary(actor: AuthUser, employeeId: number): Promise<SubstitutionSummary> {
  await assertMayView(actor, employeeId);
  return summaryOf(employeeId);
}
