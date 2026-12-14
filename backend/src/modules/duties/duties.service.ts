import { withTransaction } from "../../db/pool.js";
import { inScope, requireScope } from "../../shared/access.js";
import { isDate, isTime, minutes, todayIso } from "../../shared/dates.js";
import { badRequest, forbidden, notFound } from "../../shared/errors.js";
import type { AuthUser, Duty, DutyTypeInfo, NewDuty } from "../../shared/types.js";
import { assertMayView } from "../employees/employees.service.js";
import { getAuthUser } from "../employees/employees.repo.js";
import { audit } from "../logs/logs.service.js";
import { resolveStages, stageByName } from "../stages/stages.repo.js";
import { canAssign } from "./assignRule.js";
import {
  deleteAssignment, dutiesOf, dutyTypeByCode, dutyTypeCounts, dutyTypeExists, endAssignment, ensureSlot, findDuty,
  findOverlap, historyCount, insertAssignment, insertDutyType, listDutyTypes, scheduleOf, toDuty, validFromOf,
} from "./duties.repo.js";

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export async function myDuties(actor: AuthUser, employeeId: number): Promise<Duty[]> {
  await assertMayView(actor, employeeId);
  return (await dutiesOf(employeeId, todayIso())).map(toDuty);
}

// The schedule the person may see: everything, or only their own stage(s).
export async function schedule(actor: AuthUser, stageRequested: string): Promise<Duty[]> {
  const scope = requireScope(actor, "view_duties", "You are not allowed to see the schedule.");
  const stages = await resolveStages(scope, stageRequested);
  return (await scheduleOf(stages, todayIso())).map(toDuty);
}

export async function addDuty(actor: AuthUser, n: NewDuty): Promise<void> {
  requireScope(actor, "assign_duty", "You are not allowed to assign duties.");
  if (!n.type) throw badRequest("Choose a duty type.");
  if (!n.stage) throw badRequest("Choose a stage.");
  if (!Number.isInteger(n.userId) || n.userId <= 0) throw badRequest("Choose an employee.");
  if (!n.place || !n.place.trim()) throw badRequest("Type a place.");
  if (!Number.isInteger(n.day) || n.day < 0 || n.day > 6) throw badRequest("Choose a day.");
  if (!isTime(n.start) || !isTime(n.end)) throw badRequest("Choose the start and end times.");
  if (minutes(n.end) <= minutes(n.start)) throw badRequest("The end time must be after the start time.");

  const stage = await stageByName(n.stage);
  if (!stage) throw badRequest("Unknown stage.");
  const type = await dutyTypeByCode(n.type);
  if (!type) throw badRequest("Unknown duty type.");
  const assignee = await getAuthUser(n.userId);
  if (!assignee) throw badRequest("Choose an employee.");

  // The hierarchy and stage rules.
  const verdict = canAssign(actor, assignee, stage.id);
  if (!verdict.ok) throw forbidden(verdict.reason);

  const clash = await findOverlap(assignee.id, n.day, n.start, n.end, todayIso());
  if (clash) {
    throw badRequest(`${assignee.fullName} already has a duty at that time on ${dayNames[n.day]}: ${clash.place}, ${clash.start} to ${clash.end}.`);
  }

  const place = n.place.trim();
  await withTransaction(async (tx) => {
    const slotId = await ensureSlot(tx, stage.id, type.id, place, n.day, n.start, n.end);
    await insertAssignment(tx, slotId, assignee.id, actor.id);
  });
  audit(actor, "duty.add", `Added a ${n.type} duty for ${assignee.fullName} at ${place} (${n.stage}), ${dayNames[n.day]}, ${n.start} to ${n.end}`, n);
}

// The person must be allowed to change this duty: its stage is in their reach and its employee is below them.
async function mayChange(actor: AuthUser, dutyId: number): Promise<NonNullable<Awaited<ReturnType<typeof findDuty>>>> {
  const scope = requireScope(actor, "assign_duty", "You are not allowed to change duties.");
  const duty = await findDuty(dutyId);
  if (!duty) throw notFound("Duty not found.");
  if (!inScope(scope, duty.stageId)) throw forbidden("This duty is in another stage.");
  const assignee = await getAuthUser(duty.userId);
  if (assignee) {
    const verdict = canAssign(actor, assignee, duty.stageId);
    if (!verdict.ok) throw forbidden(verdict.reason);
  }
  return duty;
}

export async function deleteDuty(actor: AuthUser, dutyId: number): Promise<void> {
  const duty = await mayChange(actor, dutyId);
  if (await historyCount(dutyId)) {
    throw badRequest(
      "This is a weekly duty and it already has attendance or substitution history from earlier weeks, so it cannot be deleted. End it from a date instead: the history is kept.",
    );
  }
  await deleteAssignment(dutyId);
  const who = await getAuthUser(duty.userId);
  audit(actor, "duty.delete", `Removed the ${duty.type} duty of ${who?.fullName ?? `employee ${duty.userId}`} at ${duty.place} (${duty.stage}), ${dayNames[duty.day]}, ${duty.start} to ${duty.end}`, duty);
}

// The duty stops after this day. Its history stays.
export async function endDuty(actor: AuthUser, dutyId: number, lastDay: string): Promise<void> {
  const duty = await mayChange(actor, dutyId);
  if (!isDate(lastDay)) throw badRequest("Choose the last day of the duty.");
  const from = await validFromOf(dutyId);
  if (from && lastDay < from) throw badRequest("The last day cannot be before the duty started.");
  await endAssignment(dutyId, lastDay);
  const who = await getAuthUser(duty.userId);
  audit(actor, "duty.end", `Ended the ${duty.type} duty of ${who?.fullName ?? `employee ${duty.userId}`} at ${duty.place} (${duty.stage}) after ${lastDay}`, { dutyId, lastDay });
}

// ---------- Duty types ----------
export const dutyTypes = (): Promise<DutyTypeInfo[]> => listDutyTypes();
export const dutyTypeUsage = (): Promise<Record<string, number>> => dutyTypeCounts();

export async function addDutyType(actor: AuthUser, nameInput: string, colourInput: string, weightInput: number): Promise<void> {
  const name = nameInput.trim();
  if (name.length < 2 || name.length > 50) throw badRequest("Type a name of 2 to 50 characters.");
  const colour = colourInput || "#2f8f83";
  if (!/^#[0-9a-fA-F]{6}$/.test(colour)) throw badRequest("The colour must look like #2f8f83.");
  const weight = Number.isFinite(weightInput) ? weightInput : 1;
  if (weight < 0 || weight > 10) throw badRequest("The weight must be between 0 and 10.");
  const code = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (!code) throw badRequest("Type a name with letters or digits.");
  if (await dutyTypeExists(code, name)) throw badRequest("A duty type with this name already exists.");
  await insertDutyType(code, name, colour, weight);
  audit(actor, "dutytype.add", `Added the duty type "${name}"`, { name, colour, weight });
}
