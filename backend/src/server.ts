import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { pool } from "./db/pool.js";
import { startJobs } from "./jobs/scheduler.js";
import { logSystem } from "./modules/logs/logs.service.js";

const app = createApp();

app.listen(env.port, () => {
  console.log(`Backend running on http://localhost:${env.port}`);
  logSystem("info", "app", `Backend started on port ${env.port}`);
});

// Check the database once at the start, so a wrong password shows up immediately.
pool
  .query("SELECT 1")
  .then(() => {
    console.log(`Connected to MySQL (${env.db.name})`);
    logSystem("info", "db", `Connected to MySQL (${env.db.name})`);
    startJobs();
  })
  .catch((e: Error) => console.error("Cannot connect to MySQL. Check backend/.env and that MySQL is running.", e.message));

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled rejection:", reason);
  logSystem("error", "app", `Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`);
});
