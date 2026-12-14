import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { bodyOf, h, int, ok } from "../../shared/http.js";
import { getNormalDuties, setEmployeeTarget, setNormalDefault } from "./settings.service.js";

export const settingsRoutes = Router();

settingsRoutes.get("/settings/normal-duties", h(async (_req, res) => {
  res.json(await getNormalDuties(currentUser(res)));
}));

settingsRoutes.put("/settings/normal-duties", requirePermission("manage_settings"), h(async (req, res) => {
  await setNormalDefault(currentUser(res), int(bodyOf(req).value));
  ok(res);
}));

settingsRoutes.put("/users/:id/target", requirePermission("manage_settings"), h(async (req, res) => {
  const raw = bodyOf(req).value;
  const value = raw === null || raw === "" || raw === undefined ? null : int(raw);
  await setEmployeeTarget(currentUser(res), int(req.params.id), value);
  ok(res);
}));
