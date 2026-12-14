import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { bodyOf, h, stageParam, text } from "../../shared/http.js";
import { coverage, records, totals } from "./statistics.service.js";
import { syncNow } from "./statsSync.js";

export const statisticsRoutes = Router();
const viewer = requirePermission("view_statistics_all", "view_statistics_stage");

statisticsRoutes.get("/stats", viewer, h(async (req, res) => {
  res.json(await totals(currentUser(res), stageParam(req.query.stage), text(req.query.from), text(req.query.to)));
}));
statisticsRoutes.get("/stats/records", viewer, h(async (req, res) => {
  res.json(await records(currentUser(res), stageParam(req.query.stage), text(req.query.from), text(req.query.to)));
}));
statisticsRoutes.get("/stats/coverage", viewer, h(async (req, res) => {
  res.json(await coverage(currentUser(res), stageParam(req.query.stage), text(req.query.from), text(req.query.to)));
}));

// Update the statistics table now. The same job also runs every night.
statisticsRoutes.post("/stats/sync", requirePermission("run_data_sync"), h(async (req, res) => {
  const b = bodyOf(req);
  res.json(await syncNow(currentUser(res), text(b.from), text(b.to), b.create !== false));
}));
