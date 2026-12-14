import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { bodyOf, h, int, ok, stageParam, text } from "../../shared/http.js";
import { cards, markAttendance, markSubstitute, myAttendance, mySubstitutionSummary } from "./attendance.service.js";

export const attendanceRoutes = Router();
const marker = requirePermission("mark_attendance_all", "mark_attendance_stage");

attendanceRoutes.get("/cards", marker, h(async (req, res) => {
  res.json(await cards(currentUser(res), stageParam(req.query.stage), int(req.query.day), text(req.query.date)));
}));

attendanceRoutes.put("/attendance", marker, h(async (req, res) => {
  const b = bodyOf(req);
  await markAttendance(currentUser(res), int(b.dutyId), text(b.date), text(b.status));
  ok(res);
}));

attendanceRoutes.put("/substitutions/:id/attendance", marker, h(async (req, res) => {
  await markSubstitute(currentUser(res), int(req.params.id), text(bodyOf(req).status));
  ok(res);
}));

attendanceRoutes.get("/users/:id/attendance", h(async (req, res) => {
  res.json(await myAttendance(currentUser(res), int(req.params.id)));
}));

attendanceRoutes.get("/users/:id/substitution-summary", h(async (req, res) => {
  res.json(await mySubstitutionSummary(currentUser(res), int(req.params.id)));
}));
