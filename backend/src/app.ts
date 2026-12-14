import cors from "cors";
import express from "express";
import type { Express } from "express";
import { loadUser } from "./middleware/auth.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { requestLogger } from "./middleware/requestLogger.js";
import { accessRoutes } from "./modules/access/access.routes.js";
import { attendanceRoutes } from "./modules/attendance/attendance.routes.js";
import { dutiesRoutes } from "./modules/duties/duties.routes.js";
import { employeesRoutes, publicEmployeesRoutes } from "./modules/employees/employees.routes.js";
import { integrationRoutes } from "./modules/integration/integration.routes.js";
import { logsRoutes } from "./modules/logs/logs.routes.js";
import { notificationsRoutes } from "./modules/notifications/notifications.routes.js";
import { settingsRoutes } from "./modules/settings/settings.routes.js";
import { stagesRoutes } from "./modules/stages/stages.routes.js";
import { statisticsRoutes } from "./modules/statistics/statistics.routes.js";
import { substitutionsRoutes } from "./modules/substitutions/substitutions.routes.js";

// Builds the application without starting it, so it can be tested.
export function createApp(): Express {
  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(requestLogger);

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Open: the demo list of people, and the addresses used by other systems with an API key.
  app.use(publicEmployeesRoutes);
  app.use(integrationRoutes);

  // Everything below needs a signed-in person.
  app.use(loadUser);
  app.use(stagesRoutes);
  app.use(employeesRoutes); // before accessRoutes: /employees/assignable must not match /employees/:id
  app.use(accessRoutes);
  app.use(dutiesRoutes);
  app.use(attendanceRoutes);
  app.use(substitutionsRoutes);
  app.use(notificationsRoutes);
  app.use(statisticsRoutes);
  app.use(settingsRoutes);
  app.use(logsRoutes);

  app.use(errorHandler);
  return app;
}
