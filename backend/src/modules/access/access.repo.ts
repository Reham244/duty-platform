import { query } from "../../db/pool.js";
import type { Db } from "../../db/pool.js";
import type { PermissionInfo, RoleInfo } from "../../shared/types.js";

export const listPermissionRows = (): Promise<PermissionInfo[]> =>
  query<PermissionInfo>("SELECT code, name, module, scope FROM permissions ORDER BY module, code");

interface RoleRaw {
  id: number;
  code: string;
  name: string;
  description: string | null;
  hierarchyLevel: number;
  isSystem: number;
  employees: number;
}

// Every role with its permission codes and the number of employees who hold it.
export async function listRoleRows(): Promise<RoleInfo[]> {
  const roles = await query<RoleRaw>(
    `SELECT r.id AS id, r.code AS code, r.name AS name, r.description AS description,
            r.hierarchy_level AS hierarchyLevel, r.is_system AS isSystem,
            (SELECT COUNT(*) FROM employee_roles er WHERE er.role_id = r.id) AS employees
     FROM roles r ORDER BY r.hierarchy_level DESC, r.id`,
  );
  const links = await query<{ roleId: number; code: string }>(
    `SELECT rp.role_id AS roleId, p.code AS code
     FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id ORDER BY p.code`,
  );
  return roles.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    description: r.description ?? "",
    hierarchyLevel: r.hierarchyLevel,
    isSystem: Boolean(r.isSystem),
    permissions: links.filter((l) => l.roleId === r.id).map((l) => l.code),
    employees: Number(r.employees),
  }));
}

export async function roleById(id: number): Promise<RoleInfo | undefined> {
  return (await listRoleRows()).find((r) => r.id === id);
}

export async function roleByCode(code: string): Promise<RoleInfo | undefined> {
  return (await listRoleRows()).find((r) => r.code === code);
}

export async function insertRole(tx: Db, code: string, name: string, description: string, level: number, createdBy: number): Promise<number> {
  const result = await tx.run(
    "INSERT INTO roles (code, name, description, hierarchy_level, is_system, created_by) VALUES (?, ?, ?, ?, FALSE, ?)",
    [code, name, description, level, createdBy],
  );
  return result.insertId;
}

export async function updateRoleRow(tx: Db, id: number, name: string, description: string, level: number): Promise<void> {
  await tx.run("UPDATE roles SET name = ?, description = ?, hierarchy_level = ? WHERE id = ?", [name, description, level, id]);
}

export async function replaceRolePermissions(tx: Db, roleId: number, codes: string[]): Promise<void> {
  await tx.run("DELETE FROM role_permissions WHERE role_id = ?", [roleId]);
  if (codes.length > 0) {
    await tx.run("INSERT INTO role_permissions (role_id, permission_id) SELECT ?, id FROM permissions WHERE code IN (?)", [roleId, codes]);
  }
}

export async function deleteRoleRow(id: number): Promise<void> {
  await query("DELETE FROM roles WHERE id = ?", [id]);
}

// Replaces ALL roles of an employee with the given ones. They are saved as local, so a later sync never changes them.
export async function replaceEmployeeRoles(tx: Db, employeeId: number, roleIds: number[], assignedBy: number): Promise<void> {
  await tx.run("DELETE FROM employee_roles WHERE employee_id = ?", [employeeId]);
  await tx.run("INSERT INTO employee_roles (employee_id, role_id, source, assigned_by) VALUES ?", [
    roleIds.map((roleId) => [employeeId, roleId, "local", assignedBy]),
  ]);
}

// Replaces the manual stage links of an employee. Stages that come from courses are not touched.
export async function replaceStageLinks(tx: Db, employeeId: number, stageIds: number[], createdBy: number): Promise<void> {
  await tx.run("DELETE FROM employee_stage_links WHERE employee_id = ?", [employeeId]);
  if (stageIds.length > 0) {
    await tx.run("INSERT INTO employee_stage_links (employee_id, stage_id, created_by) VALUES ?", [
      stageIds.map((stageId) => [employeeId, stageId, createdBy]),
    ]);
  }
}

export interface EmployeeDetail {
  id: number;
  employeeCode: string;
  fullName: string;
  email: string;
  jobTitle: string | null;
  department: string | null;
  lmsRoleKey: string | null;
  lastSyncedAt: string | null;
  roles: { id: number; code: string; name: string; level: number; source: string }[];
  stages: { id: number; name: string; sources: string }[];
  courses: { code: string; name: string }[];
}

export async function employeeDetail(id: number): Promise<EmployeeDetail | undefined> {
  const e = (
    await query<Omit<EmployeeDetail, "roles" | "stages" | "courses">>(
      `SELECT id, employee_code AS employeeCode, full_name AS fullName, email, job_title AS jobTitle,
              department, lms_role_key AS lmsRoleKey, last_synced_at AS lastSyncedAt
       FROM employees WHERE id = ?`,
      [id],
    )
  )[0];
  if (!e) return undefined;
  const roles = await query<EmployeeDetail["roles"][number]>(
    `SELECT r.id AS id, r.code AS code, r.name AS name, r.hierarchy_level AS level, er.source AS source
     FROM employee_roles er JOIN roles r ON r.id = er.role_id WHERE er.employee_id = ? ORDER BY r.hierarchy_level DESC`,
    [id],
  );
  const stages = await query<EmployeeDetail["stages"][number]>(
    `SELECT s.id AS id, s.name AS name, es.sources AS sources
     FROM v_employee_stages es JOIN stages s ON s.id = es.stage_id WHERE es.employee_id = ? ORDER BY s.id`,
    [id],
  );
  const courses = await query<EmployeeDetail["courses"][number]>(
    `SELECT c.code AS code, c.name AS name
     FROM employee_courses ec JOIN courses c ON c.id = ec.course_id WHERE ec.employee_id = ? ORDER BY c.code`,
    [id],
  );
  return { ...e, roles, stages, courses };
}
