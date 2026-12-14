import { query, run } from "../../db/pool.js";
import { canAny } from "../../shared/access.js";
import { badRequest, forbidden, notFound } from "../../shared/errors.js";
import type { AuthUser, NormalDuties } from "../../shared/types.js";
import { getAuthUser } from "../employees/employees.repo.js";
import { audit } from "../logs/logs.service.js";

// The normal number of duties per week: a school default, and a different number for some employees.
export async function getNormalDuties(actor: AuthUser): Promise<NormalDuties> {
  if (!canAny(actor, "view_statistics_all", "view_statistics_stage", "manage_settings")) throw forbidden("You are not allowed to see this setting.");
  const setting = (await query<{ v: string }>("SELECT setting_value AS v FROM settings WHERE name = 'normal_duties_per_week'"))[0];
  const rows = await query<{ id: number; target: number }>("SELECT id, CAST(weekly_target AS DOUBLE) AS target FROM employees WHERE weekly_target IS NOT NULL");
  const perUser: Record<number, number> = {};
  rows.forEach((r) => {
    perUser[r.id] = Number(r.target);
  });
  return { default: Number(setting?.v ?? 5), perUser };
}

export async function setNormalDefault(actor: AuthUser, value: number): Promise<void> {
  if (!Number.isFinite(value) || value < 0 || value > 50) throw badRequest("Enter a number between 0 and 50.");
  await run(
    "INSERT INTO settings (name, setting_value) VALUES ('normal_duties_per_week', ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)",
    [String(value)],
  );
  audit(actor, "settings.change", `Set the normal duties per week to ${value}`, { value });
}

// value null means "use the school default".
export async function setEmployeeTarget(actor: AuthUser, employeeId: number, value: number | null): Promise<void> {
  const person = await getAuthUser(employeeId);
  if (!person) throw notFound("Employee not found.");
  if (value !== null && (!Number.isFinite(value) || value < 0 || value > 50)) {
    throw badRequest("Enter a number between 0 and 50, or leave it empty for the school default.");
  }
  await run("UPDATE employees SET weekly_target = ? WHERE id = ?", [value, employeeId]);
  audit(actor, "settings.change", `Set the normal duties per week of ${person.fullName} to ${value === null ? "the school default" : value}`, { employeeId, value });
}
