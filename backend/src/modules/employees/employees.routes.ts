import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { h, stageParam } from "../../shared/http.js";
import { listAuthUsers } from "./employees.repo.js";
import { assignableEmployees } from "./employees.service.js";

// Open: the demo "view as" list. Real sign-in removes it.
export const publicEmployeesRoutes = Router();
publicEmployeesRoutes.get("/users", h(async (_req, res) => {
  res.json(await listAuthUsers());
}));

// Needs a signed-in person.
export const employeesRoutes = Router();

// Who this person may assign duties to (the Add duty form uses it).
employeesRoutes.get("/employees/assignable", h(async (req, res) => {
  res.json(await assignableEmployees(currentUser(res), stageParam(req.query.stage)));
}));
