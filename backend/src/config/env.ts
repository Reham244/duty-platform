import "dotenv/config";

// Reads a number from the environment. Falls back when it is missing or not a number.
function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

// All settings in one place. The rest of the code never reads process.env directly.
export const env = {
  port: num("PORT", 3000),
  db: {
    host: process.env.DB_HOST ?? "localhost",
    port: num("DB_PORT", 3306),
    user: process.env.DB_USER ?? "root",
    password: process.env.DB_PASSWORD ?? "",
    name: process.env.DB_NAME ?? "duty_platform_v2",
  },
  reminderMinutes: num("REMINDER_MINUTES", 10),
  systemLogDays: num("SYSTEM_LOG_DAYS", 14),
  syncAt: process.env.SYNC_AT ?? "23:30",
  integrationKey: process.env.INTEGRATION_KEY ?? "",
};
