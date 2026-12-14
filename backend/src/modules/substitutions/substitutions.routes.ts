import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { bodyOf, h, idList, int, ok, stageParam, text } from "../../shared/http.js";
import {
  addSubstitution, cancelRequest, candidates, listOn, myRequests, mySubstituteDuties, needs, requestForDay, requestSubstitution,
} from "./substitutions.service.js";

export const substitutionsRoutes = Router();
const manager = requirePermission("manage_substitutions_all", "manage_substitutions_stage");

// ---------- Requests: the employee's own, or a supervisor's for them ----------
substitutionsRoutes.get("/users/:id/requests", h(async (req, res) => {
  res.json(await myRequests(currentUser(res), int(req.params.id)));
}));

substitutionsRoutes.post("/requests", h(async (req, res) => {
  const b = bodyOf(req);
  const actor = currentUser(res);
  if (b.allDay === true) {
    await requestForDay(actor, int(b.userId ?? actor.id), text(b.date), text(b.reason));
  } else {
    await requestSubstitution(actor, idList(b.dutyIds), text(b.date), text(b.reason));
  }
  ok(res);
}));

substitutionsRoutes.delete("/requests/:id", h(async (req, res) => {
  await cancelRequest(currentUser(res), int(req.params.id));
  ok(res);
}));

substitutionsRoutes.get("/users/:id/substitute-duties", h(async (req, res) => {
  res.json(await mySubstituteDuties(currentUser(res), int(req.params.id)));
}));

// ---------- The supervisor's side ----------
substitutionsRoutes.get("/needs-substitute", manager, h(async (req, res) => {
  res.json(await needs(currentUser(res), text(req.query.date), stageParam(req.query.stage)));
}));

substitutionsRoutes.get("/duties/:id/available-substitutes", manager, h(async (req, res) => {
  res.json(await candidates(currentUser(res), int(req.params.id), text(req.query.date)));
}));

substitutionsRoutes.post("/substitutions", manager, h(async (req, res) => {
  const b = bodyOf(req);
  await addSubstitution(currentUser(res), int(b.dutyId), text(b.date), int(b.substituteId), text(b.reason));
  ok(res);
}));

substitutionsRoutes.get("/substitutions", manager, h(async (req, res) => {
  res.json(await listOn(currentUser(res), text(req.query.date), stageParam(req.query.stage)));
}));
