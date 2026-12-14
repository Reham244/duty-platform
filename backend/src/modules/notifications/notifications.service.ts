import { inScope, requireScope } from "../../shared/access.js";
import { isDate, minutes, weekdayOf } from "../../shared/dates.js";
import { badRequest } from "../../shared/errors.js";
import type { AppNotification, AuthUser } from "../../shared/types.js";
import { listDutyTypes } from "../duties/duties.repo.js";
import { audit } from "../logs/logs.service.js";
import {
  claimReminder, clearReminderLog, countUnread, dutiesByIds, dutiesStartingBetween, insertNotification, listFor,
  markAllRead, markRead, openRequestsOn, substitutesOn,
} from "./notifications.repo.js";

export { insertNotification as createNotification };

export const myNotifications = (actor: AuthUser): Promise<AppNotification[]> => listFor(actor.id);
export const unreadCount = (actor: AuthUser): Promise<number> => countUnread(actor.id);
export const readOne = (actor: AuthUser, id: number): Promise<void> => markRead(id, actor.id);
export const readAll = (actor: AuthUser): Promise<void> => markAllRead(actor.id);

// Tells the employees on the given duties that their duty is starting.
// When a duty has a substitute, the substitute is told. An excused employee is not.
export async function notifyDuties(actor: AuthUser, dutyIds: number[], date: string): Promise<number> {
  const scope = requireScope(actor, "send_notifications", "You are not allowed to send notifications.");
  if (!isDate(date)) throw badRequest("Choose a date.");
  const duties = (await dutiesByIds(dutyIds)).filter((d) => inScope(scope, d.stageId));
  if (duties.length === 0) return 0;
  const subs = await substitutesOn(date, duties.map((d) => d.id));
  const types = await listDutyTypes();
  let sent = 0;
  for (const d of duties) {
    const sub = subs.find((s) => s.assignmentId === d.id);
    const typeName = types.find((t) => t.code === d.type)?.name ?? d.type;
    await insertNotification(
      sub ? sub.substituteId : d.userId,
      "duty-reminder",
      "Your duty is starting",
      `${typeName} at ${d.place} (${d.stage}), ${d.start} to ${d.end}, ${date}.`,
      actor.id,
    );
    sent += 1;
  }
  audit(actor, "notify.send", `Sent duty notifications to ${sent} ${sent === 1 ? "employee" : "employees"} for ${date}`, { date, sent });
  return sent;
}

// Sends one reminder per duty that starts within the next `ahead` minutes. The reminder log stops a second one.
export async function runReminders(date: string, nowMinutes: number, ahead: number): Promise<number> {
  const duties = await dutiesStartingBetween(date, weekdayOf(date), nowMinutes * 60, (nowMinutes + ahead) * 60);
  if (duties.length === 0) return 0;
  const ids = duties.map((d) => d.id);
  const subs = await substitutesOn(date, ids);
  const requested = await openRequestsOn(date, ids);
  const types = await listDutyTypes();

  let sent = 0;
  for (const d of duties) {
    const sub = subs.find((s) => s.assignmentId === d.id);
    // Someone who asked for a substitute for this duty is not reminded, unless someone is covering.
    if (!sub && requested.includes(d.id)) continue;
    if (!(await claimReminder(d.id, date))) continue; // already sent
    const typeName = types.find((t) => t.code === d.type)?.name ?? d.type;
    await insertNotification(
      sub ? sub.substituteId : d.userId,
      "duty-reminder",
      "Your duty starts soon",
      `${typeName} at ${d.place} (${d.stage}) starts at ${d.start}, in ${minutes(d.start) - nowMinutes} minutes.`,
      null,
    );
    sent += 1;
  }
  return sent;
}

// The demo tool: run the check as if it were a given date and time. "again" allows sending a second time.
export async function runReminderCheck(actor: AuthUser, date: string, time: string, again: boolean): Promise<number> {
  const [hh = "", mm = ""] = time.split(":");
  const nowMinutes = Number(hh) * 60 + Number(mm);
  if (!isDate(date) || hh === "" || !Number.isFinite(nowMinutes)) throw badRequest("Choose a date and a time.");
  if (again) await clearReminderLog(date);
  const sent = await runReminders(date, nowMinutes, 10);
  audit(actor, "reminders.run", `Ran the reminder check for ${date} at ${time}: ${sent} sent`, { date, time, sent });
  return sent;
}
