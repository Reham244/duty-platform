import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { notFound } from "../../shared/errors.js";
import { bodyOf, h, idList, int, ok, text } from "../../shared/http.js";
import {
  createRole, deleteRole, employeeDetail, permissionCatalogue, rolesList, setEmployeeRoles, setEmployeeStages,
  setSingleRole, updateRole,
} from "./access.service.js";

export const accessRoutes = Router();
const manage = requirePermission("manage_roles");

accessRoutes.get("/permissions", manage, h(async (_req, res) => {
  res.json(await permissionCatalogue());
}));

accessRoutes.get("/roles", manage, h(async (_req, res) => {
  res.json(await rolesList());
}));

accessRoutes.post("/roles", manage, h(async (req, res) => {
  const b = bodyOf(req);
  res.status(201).json(
    await createRole(currentUser(res), {
      code: text(b.code),
      name: text(b.name),
      description: text(b.description),
      hierarchyLevel: int(b.hierarchyLevel),
      permissions: Array.isArray(b.permissions) ? b.permissions.filter((p): p is string => typeof p === "string") : [],
    }),
  );
}));

accessRoutes.put("/roles/:id", manage, h(async (req, res) => {
  const b = bodyOf(req);
  res.json(
    await updateRole(currentUser(res), int(req.params.id), {
      name: text(b.name),
      description: text(b.description),
      hierarchyLevel: int(b.hierarchyLevel),
      permissions: Array.isArray(b.permissions) ? b.permissions.filter((p): p is string => typeof p === "string") : [],
    }),
  );
}));

accessRoutes.delete("/roles/:id", manage, h(async (req, res) => {
  await deleteRole(currentUser(res), int(req.params.id));
  ok(res);
}));

accessRoutes.get("/employees/:id", manage, h(async (req, res) => {
  const detail = await employeeDetail(int(req.params.id));
  if (!detail) throw notFound("Employee not found.");
  res.json(detail);
}));

accessRoutes.put("/employees/:id/roles", manage, h(async (req, res) => {
  await setEmployeeRoles(currentUser(res), int(req.params.id), idList(bodyOf(req).roleIds));
  ok(res);
}));

accessRoutes.put("/employees/:id/stages", manage, h(async (req, res) => {
  await setEmployeeStages(currentUser(res), int(req.params.id), idList(bodyOf(req).stageIds));
  ok(res);
}));

// Kept for the current Staff and roles screen: one role per person.
accessRoutes.put("/users/:id/role", manage, h(async (req, res) => {
  const b = bodyOf(req);
  await setSingleRole(currentUser(res), int(req.params.id), text(b.role), text(b.homeStage));
  ok(res);
}));
