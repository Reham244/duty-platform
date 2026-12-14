import { env } from "../config/env.js";
import { addDays, localDate, todayIso } from "../shared/dates.js";
import { audit, logSystem, purgeSystemLog } from "../modules/logs/logs.service.js";
import { runReminders } from "../modules/notifications/notifications.service.js";
import { tableIsEmpty } from "../modules/statistics/statistics.repo.js";
import { runNightlySync, syncStatsRange } from "../modules/statistics/statsSync.js";

const MINUTE = 60 * 1000;

const pad = (n: number): string => String(n).padStart(2, "0");

function failed(job: string): (e: Error) => void {
  return (e) => {
    console.error(`${job} failed:`, e.message);
    logSystem("error", "scheduler", `${job} failed: ${e.message}`);
  };
}

// Duty reminders: every minute, announce the duties that start within REMINDER_MINUTES.
function startReminders(): void {
  const tick = (): void => {
    const now = new Date();
    runReminders(localDate(now), now.getHours() * 60 + now.getMinutes(), env.reminderMinutes)
      .then((sent) => {
        if (sent > 0) {
          audit(null, "reminders.auto", `Sent ${sent} automatic duty reminder(s) for ${localDate(now)}`, { sent });
          logSystem("info", "scheduler", `Sent ${sent} automatic duty reminder(s)`);
        }
      })
      .catch(failed("Reminder check"));
  };
  setInterval(tick, MINUTE);
  tick();
}

// The statistics table: updated every day at SYNC_AT. At start it is built if empty, or caught up.
function startNightlySync(): void {
  let lastRun = "";
  setInterval(() => {
    const now = new Date();
    if (`${pad(now.getHours())}:${pad(now.getMinutes())}` === env.syncAt && lastRun !== localDate(now)) {
      lastRun = localDate(now);
      runNightlySync().catch(failed("Statistics sync"));
    }
  }, MINUTE);

  tableIsEmpty()
    .then(async (empty) => {
      if (!empty) {
        await runNightlySync();
        return;
      }
      const today = todayIso();
      const result = await syncStatsRange(addDays(today, -60), today, true);
      logSystem("info", "scheduler", `The statistics table was empty: built ${result.created} rows for ${result.days} days`);
      console.log(`Statistics table built: ${result.created} rows for ${result.days} days.`);
    })
    .catch(failed("Statistics sync"));
}

// Old system log lines are removed every few hours.
function startLogCleanup(): void {
  const purge = (): void => {
    purgeSystemLog(env.systemLogDays)
      .then((removed) => {
        if (removed > 0) logSystem("info", "scheduler", `Removed ${removed} system log lines older than ${env.systemLogDays} days`);
      })
      .catch(failed("Log cleanup"));
  };
  setInterval(purge, 6 * 60 * MINUTE);
  purge();
}

export function startJobs(): void {
  startReminders();
  startNightlySync();
  startLogCleanup();
  console.log(`Jobs on: reminders ${env.reminderMinutes} min before duties, statistics sync at ${env.syncAt}.`);
}
