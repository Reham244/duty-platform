import { query } from "../../db/pool.js";
import type { AuthUser, Person } from "../../shared/types.js";

interface EmployeeRow {
  id: number;
  fullName: string;
  subject: string | null;
}
interface RoleRow {
  employeeId: number;
  code: string;
  name: string;
  level: number;
}
interface PermissionRow {
  employeeId: number;
  code: string;
}
interface StageRow {
  employeeId: number;
  stageId: number;
  name: string;
}

function group<T extends { employeeId: number }>(rows: T[]): Map<number, T[]> {
  const out = new Map<number, T[]>();
  for (const r of rows) {
    const list = out.get(r.employeeId) ?? [];
    list.push(r);
    out.set(r.employeeId, list);
  }
  return out;
}

// Loads active employees with their roles, permissions and stages (4 queries, whatever the number of people).
export async function loadAuthUsers(onlyId?: number): Promise<AuthUser[]> {
  const people = await query<EmployeeRow>(
    `SELECT e.id AS id, e.full_name AS fullName, e.subject AS subject
     FROM employees e
     WHERE e.is_active = TRUE${onlyId === undefined ? "" : " AND e.id = ?"}
     ORDER BY e.id`,
    onlyId === undefined ? [] : [onlyId],
  );
  if (people.length === 0) return [];
  const ids = people.map((p) => p.id);

  const roles = group(
    await query<RoleRow>(
      `SELECT er.employee_id AS employeeId, r.code AS code, r.name AS name, r.hierarchy_level AS level
       FROM employee_roles er JOIN roles r ON r.id = er.role_id
       WHERE er.employee_id IN (?)
       ORDER BY r.hierarchy_level DESC, r.id`,
      [ids],
    ),
  );
  const permissions = group(
    await query<PermissionRow>(
      "SELECT employee_id AS employeeId, permission_code AS code FROM v_employee_permissions WHERE employee_id IN (?)",
      [ids],
    ),
  );
  const stages = group(
    await query<StageRow>(
      `SELECT es.employee_id AS employeeId, s.id AS stageId, s.name AS name
       FROM v_employee_stages es JOIN stages s ON s.id = es.stage_id
       WHERE s.is_active = TRUE AND es.employee_id IN (?)
       ORDER BY s.id`,
      [ids],
    ),
  );

  return people.map((p) => {
    const mine = roles.get(p.id) ?? [];
    const top = mine[0]; // the role with the highest level
    const myStages = stages.get(p.id) ?? [];
    const user: AuthUser = {
      id: p.id,
      fullName: p.fullName,
      role: top?.code ?? "none",
      roleName: top?.name ?? "No role",
      stages: myStages.map((s) => s.name),
      stageIds: myStages.map((s) => s.stageId),
      permissions: (permissions.get(p.id) ?? []).map((x) => x.code).sort(),
      authorityLevel: top?.level ?? 0,
    };
    if (p.subject) user.subject = p.subject;
    const first = myStages[0];
    if (first) user.homeStage = first.name;
    return user;
  });
}

export async function getAuthUser(id: number): Promise<AuthUser | undefined> {
  return (await loadAuthUsers(id))[0];
}

export const listAuthUsers = (): Promise<AuthUser[]> => loadAuthUsers();

// A light list of everyone, including people who are no longer active (old records still point to them).
export async function personMap(): Promise<Map<number, Person>> {
  const rows = await query<{ id: number; fullName: string; subject: string | null; role: string | null }>(
    `SELECT e.id AS id, e.full_name AS fullName, e.subject AS subject,
            (SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.role_id
             WHERE er.employee_id = e.id ORDER BY r.hierarchy_level DESC, r.id LIMIT 1) AS role
     FROM employees e`,
  );
  const out = new Map<number, Person>();
  for (const r of rows) {
    const person: Person = { id: r.id, fullName: r.fullName, role: r.role ?? "none" };
    if (r.subject) person.subject = r.subject;
    out.set(r.id, person);
  }
  return out;
}

export async function findPerson(id: number): Promise<Person | undefined> {
  return (await personMap()).get(id);
}
