import { Router } from "express";
import type { RequestHandler } from "express";
import { env } from "../../config/env.js";
import { isDate, isTime } from "../../shared/dates.js";
import { badRequest, notFound, unauthorized } from "../../shared/errors.js";
import { keyMatches } from "../../shared/apiKey.js";
import { bodyOf, h, text } from "../../shared/http.js";
import { leaveCheck, resolveEmployee } from "./leaveCheck.js";
import { parsePayload } from "./lmsPayload.js";
import { syncFromLms } from "./lmsSync.js";

export const integrationRoutes = Router();

const requireApiKey: RequestHandler = (req, _res, next) => {
  if (!keyMatches(req.header("x-api-key"), env.integrationKey)) {
    next(unauthorized("Missing or wrong API key."));
    return;
  }
  next();
};

// For the HR portal: may this employee take leave? Partial leave stays blocked until each duty has a request.
integrationRoutes.get("/integration/leave-check", requireApiKey, h(async (req, res) => {
  const date = text(req.query.date);
  const from = text(req.query.from) || "00:00";
  const to = text(req.query.to) || "23:59";
  const need = text(req.query.require) === "covered" ? "covered" : "requested";
  const who = text(req.query.employee);
  if (!who || !isDate(date) || !isTime(from) || !isTime(to)) throw badRequest("Send employee, date (YYYY-MM-DD) and optionally from and to (HH:MM).");
  const employee = await resolveEmployee(who);
  if (!employee) throw notFound("Employee not found.");
  res.json(await leaveCheck(employee.id, employee.name, date, from, to, need));
}));

// For the main LMS: people, stages and courses. Roles are inherited only when a person is first created.
integrationRoutes.post("/integration/sync", requireApiKey, h(async (req, res) => {
  res.json(await syncFromLms(parsePayload(bodyOf(req))));
}));
