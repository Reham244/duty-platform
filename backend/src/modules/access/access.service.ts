import { withTransaction } from "../../db/pool.js";
import { can } from "../../shared/access.js";
import { badRequest, forbidden, notFound } from "../../shared/errors.js";
import type { AuthUser, RoleInfo } from "../../shared/types.js";
import { getAuthUser } from "../employees/employees.repo.js";
import { audit } from "../logs/logs.service.js";
import { listStages } from "../stages/stages.repo.js";
import {
  deleteRoleRow, insertRole, listPermissionRows, listRoleRows, replaceEmployeeRoles, replaceRolePermissions,
  replaceStageLinks, roleByCode, roleById, updateRoleRow,
} from "./access.repo.js";

export { employeeDetail } from "./access.repo.js";
export const permissionCatalogue = listPermissionRows;
export const rolesList = listRoleRows;

const CODE_RE = /^[a-z][a-z0-9_]{2,39}$/;

export interface RoleInput {
  code: string;
  name: string;
  description: string;
  hierarchyLevel: number;
  permissions: string[];
}

// A person cannot give a role a permission they do not have, nor create a role above their own level.
async function checkRoleContent(actor: AuthUser, name: string, level: number, permissions: string[]): Promise<void> {
  if (name.trim().length < 2 || name.trim().length > 60) throw badRequest("The role name must have 2 to 60 characters.");
  if (!Number.isInteger(level) || level < 0 || level > 1000) throw badRequest("The hierarchy level must be a whole number from 0 to 1000.");
  if (level > actor.authorityLevel) throw forbidden("You cannot give a role a level above your own.");
  const catalogue = new Set((await listPermissionRows()).map((p) => p.code));
  for (const p of permissions) {
    if (!catalogue.has(p)) throw badRequest(`Unknown permission: ${p}.`);
    if (!can(actor, p)) throw forbidden(`You cannot give a permission you do not have: ${p}.`);
  }
}

export async function createRole(actor: AuthUser, input: RoleInput): Promise<RoleInfo> {
  if (!CODE_RE.test(input.code)) throw badRequest("The code must be 3 to 40 characters: lowercase letters, digits and underscores, starting with a letter.");
  if (await roleByCode(input.code)) throw badRequest("A role with this code already exists.");
  await checkRoleContent(actor, input.name, input.hierarchyLevel, input.permissions);
  const id = await withTransaction(async (tx) => {
    const roleId = await insertRole(tx, input.code, input.name.trim(), input.description.trim(), input.hierarchyLevel, actor.id);
    await replaceRolePermissions(tx, roleId, input.permissions);
    return roleId;
  });
  audit(actor, "role.create", `Created the role "${input.name.trim()}" (level ${input.hierarchyLevel}) with ${input.permissions.length} permissions`, input);
  const created = await roleById(id);
  if (!created) throw notFound("The role was not found after saving.");
  return created;
}

export async function updateRole(actor: AuthUser, id: number, input: Omit<RoleInput, "code">): Promise<RoleInfo> {
  const role = await roleById(id);
  if (!role) throw notFound("Role not found.");
  if (role.code === "admin") throw forbidden("The admin role cannot be changed.");
  if (role.hierarchyLevel > actor.authorityLevel) throw forbidden("You cannot change a role above your own level.");
  await checkRoleContent(actor, input.name, input.hierarchyLevel, input.permissions);
  await withTransaction(async (tx) => {
    await updateRoleRow(tx, id, input.name.trim(), input.description.trim(), input.hierarchyLevel);
    await replaceRolePermissions(tx, id, input.permissions);
  });
  audit(actor, "role.update", `Changed the role "${role.name}": level ${input.hierarchyLevel}, ${input.permissions.length} permissions`, input);
  const updated = await roleById(id);
  if (!updated) throw notFound("The role was not found after saving.");
  return updated;
}

export async function deleteRole(actor: AuthUser, id: number): Promise<void> {
  const role = await roleById(id);
  if (!role) throw notFound("Role not found.");
  if (role.isSystem) throw badRequest("A built-in role cannot be deleted.");
  if (role.employees > 0) throw badRequest(`${role.employees} employee(s) have this role. Change their roles first.`);
  await deleteRoleRow(id);
  audit(actor, "role.delete", `Deleted the role "${role.name}"`, { roleId: id });
}

// Someone may change the roles or stages of people at their own level or below, never above.
async function targetOf(actor: AuthUser, employeeId: number): Promise<AuthUser> {
  const target = await getAuthUser(employeeId);
  if (!target) throw notFound("Employee not found.");
  if (target.authorityLevel > actor.authorityLevel) throw forbidden("You cannot change someone above your level.");
  return target;
}

// Replaces the roles of an employee. The new roles are saved as local: a later sync from the LMS never overwrites them.
export async function setEmployeeRoles(actor: AuthUser, employeeId: number, roleIds: number[]): Promise<void> {
  const target = await targetOf(actor, employeeId);
  if (roleIds.length === 0) throw badRequest("Choose at least one role.");
  const all = await listRoleRows();
  const chosen = roleIds.map((id) => all.find((r) => r.id === id));
  const roles: RoleInfo[] = [];
  for (const r of chosen) {
    if (!r) throw badRequest("Unknown role.");
    if (r.hierarchyLevel > actor.authorityLevel) throw forbidden(`You cannot give the role "${r.name}": it is above your level.`);
    roles.push(r);
  }
  if (actor.id === employeeId && !roles.some((r) => r.permissions.includes("manage_roles"))) {
    throw badRequest("You cannot remove your own access to role management.");
  }
  await withTransaction((tx) => replaceEmployeeRoles(tx, employeeId, roles.map((r) => r.id), actor.id));
  audit(actor, "role.change", `Changed the roles of ${target.fullName} from ${target.roleName} to ${roles.map((r) => r.name).join(", ")}`, {
    employeeId, roleIds,
  });
}

// Replaces the manual stage links of an employee (for staff who have no courses).
export async function setEmployeeStages(actor: AuthUser, employeeId: number, stageIds: number[]): Promise<void> {
  const target = await targetOf(actor, employeeId);
  const stages = await listStages();
  for (const id of stageIds) if (!stages.some((s) => s.id === id)) throw badRequest("Unknown stage.");
  await withTransaction((tx) => replaceStageLinks(tx, employeeId, stageIds, actor.id));
  audit(actor, "stage.link", `Set the stages of ${target.fullName} to ${stages.filter((s) => stageIds.includes(s.id)).map((s) => s.name).join(", ") || "none"}`, {
    employeeId, stageIds,
  });
}

// For the current Staff and roles screen: one role by its code. A head of stage needs a stage.
export async function setSingleRole(actor: AuthUser, employeeId: number, roleCode: string, stageName: string): Promise<void> {
  const role = await roleByCode(roleCode);
  if (!role) throw badRequest("Unknown role.");
  let stageId: number | undefined;
  if (roleCode === "head_of_stage") {
    const stage = (await listStages()).find((s) => s.name === stageName);
    if (!stage) throw badRequest("A head of stage needs a stage.");
    stageId = stage.id;
  }
  await setEmployeeRoles(actor, employeeId, [role.id]);
  if (stageId !== undefined) await setEmployeeStages(actor, employeeId, [stageId]);
}
