import type { Role } from "./types";

export type ScreenId =
  | "myDuties"
  | "attendance"
  | "substitutions"
  | "schedule"
  | "stats"
  | "allStats"
  | "dutyTypes"
  | "users"
  | "sessions"
  | "notifications"
  | "activity";

export const screens: Record<ScreenId, { title: string; about: string; ready: boolean }> = {
  myDuties: { title: "My duties", about: "Your weekly duties and your own attendance.", ready: true },
  attendance: { title: "Attendance cards", about: "Mark Present, Late or Absent for each duty.", ready: true },
  substitutions: { title: "Substitutions", about: "See substitution requests and add a substitute for a duty.", ready: true },
  schedule: { title: "Manage schedule", about: "Add and remove duties, and assign employees, for each stage.", ready: true },
  stats: { title: "Stage statistics", about: "Attendance, workload and substitutions for the employees in your stage.", ready: true },
  allStats: { title: "All stages statistics", about: "Attendance, workload and substitutions for every stage.", ready: true },
  dutyTypes: { title: "Duty types", about: "Add the kinds of duty (snack, break, dismissal, after-school program, and so on).", ready: true },
  users: { title: "Staff and roles", about: "Pick a person and assign their role.", ready: true },
  sessions: { title: "Session attendance", about: "Sessions now start in the LMS.", ready: false },
  notifications: { title: "Notifications", about: "Reminders about your duties and substitutions.", ready: true },
  activity: { title: "Logs", about: "The audit log (who did what) and the system log (API requests, errors and scheduled jobs).", ready: true },
};

const labels: Record<string, string> = {
  employee: "Employee",
  teacher: "Teacher",
  supervisor: "Supervisor",
  head_of_stage: "Head of stage",
  admin: "Admin",
  hr: "HR",
  matron: "Matron",
};

// A custom role made by an admin has no fixed label, so its code is shown.
export const roleLabels = new Proxy(labels, {
  get: (target, key) => (typeof key === "string" ? (target[key] ?? key) : undefined),
}) as Record<Role, string>;

// The menu follows the permissions of the person, not the name of their role.
export function menuFor(user: { permissions: string[] }): ScreenId[] {
  const has = (...codes: string[]) => codes.some((c) => user.permissions.includes(c));
  const manager = has("mark_attendance_all", "mark_attendance_stage");
  const menu: ScreenId[] = [];
  if (has("view_own_duties") && !manager) menu.push("myDuties");
  if (manager) menu.push("attendance");
  if (has("manage_substitutions_all", "manage_substitutions_stage")) menu.push("substitutions");
  if (has("view_duties_all", "view_duties_stage")) menu.push("schedule");
  if (has("view_statistics_all")) menu.push("allStats");
  else if (has("view_statistics_stage")) menu.push("stats");
  if (has("manage_duty_types")) menu.push("dutyTypes");
  if (has("manage_roles", "manage_settings")) menu.push("users");
  if (has("view_audit_log", "view_system_log")) menu.push("activity");
  if (has("view_own_duties") && manager) menu.push("myDuties");
  menu.push("notifications");
  return menu;
}