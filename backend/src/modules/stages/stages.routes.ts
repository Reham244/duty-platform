import { Router } from "express";
import { h } from "../../shared/http.js";
import { listStages } from "./stages.repo.js";

export const stagesRoutes = Router();

stagesRoutes.get("/stages", h(async (_req, res) => {
  res.json((await listStages()).map((s) => s.name));
}));
