import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { bodyOf, h, int, ok, stageParam, text } from "../../shared/http.js";
import type { NewDuty } from "../../shared/types.js";
import { addDuty, addDutyType, deleteDuty, dutyTypes, dutyTypeUsage, endDuty, myDuties, schedule } from "./duties.service.js";

export const dutiesRoutes = Router();

dutiesRoutes.get("/duty-types", h(async (_req, res) => {
  res.json(await dutyTypes());
}));
dutiesRoutes.get("/duty-types/counts", h(async (_req, res) => {
  res.json(await dutyTypeUsage());
}));
dutiesRoutes.post("/duty-types", requirePermission("manage_duty_types"), h(async (req, res) => {
  const b = bodyOf(req);
  await addDutyType(currentUser(res), text(b.name), text(b.colour), b.weight === undefined ? 1 : int(b.weight));
  ok(res);
}));

dutiesRoutes.get("/users/:id/duties", h(async (req, res) => {
  res.json(await myDuties(currentUser(res), int(req.params.id)));
}));

// The schedule of a stage (or all stages) for people who may see it.
dutiesRoutes.get("/schedule", requirePermission("view_duties_all", "view_duties_stage"), h(async (req, res) => {
  res.json(await schedule(currentUser(res), stageParam(req.query.stage)));
}));

dutiesRoutes.post("/duties", requirePermission("assign_duty_all", "assign_duty_stage"), h(async (req, res) => {
  const b = bodyOf(req);
  const duty: NewDuty = {
    stage: text(b.stage),
    type: text(b.type),
    place: text(b.place),
    day: int(b.day),
    start: text(b.start),
    end: text(b.end),
    userId: int(b.userId),
  };
  await addDuty(currentUser(res), duty);
  ok(res);
}));

dutiesRoutes.delete("/duties/:id", requirePermission("assign_duty_all", "assign_duty_stage"), h(async (req, res) => {
  await deleteDuty(currentUser(res), int(req.params.id));
  ok(res);
}));

// Ends a duty after a date and keeps its history.
dutiesRoutes.post("/duties/:id/end", requirePermission("assign_duty_all", "assign_duty_stage"), h(async (req, res) => {
  await endDuty(currentUser(res), int(req.params.id), text(bodyOf(req).lastDay));
  ok(res);
}));
