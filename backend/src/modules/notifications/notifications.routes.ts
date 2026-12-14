import { Router } from "express";
import { currentUser } from "../../middleware/auth.js";
import { requirePermission } from "../../middleware/permissions.js";
import { bodyOf, h, idList, int, ok, text } from "../../shared/http.js";
import { myNotifications, notifyDuties, readAll, readOne, runReminderCheck, unreadCount } from "./notifications.service.js";

export const notificationsRoutes = Router();

notificationsRoutes.get("/notifications", h(async (_req, res) => {
  res.json(await myNotifications(currentUser(res)));
}));
notificationsRoutes.get("/notifications/unread-count", h(async (_req, res) => {
  res.json({ count: await unreadCount(currentUser(res)) });
}));
notificationsRoutes.put("/notifications/read-all", h(async (_req, res) => {
  await readAll(currentUser(res));
  ok(res);
}));
notificationsRoutes.put("/notifications/:id/read", h(async (req, res) => {
  await readOne(currentUser(res), int(req.params.id));
  ok(res);
}));

// Notify the employees on duty.
notificationsRoutes.post("/notifications/duties", requirePermission("send_notifications_all", "send_notifications_stage"), h(async (req, res) => {
  const b = bodyOf(req);
  res.json({ sent: await notifyDuties(currentUser(res), idList(b.dutyIds), text(b.date)) });
}));

// Demo tool: run the reminder check for a chosen date and time.
notificationsRoutes.post("/reminders/run", requirePermission("run_data_sync"), h(async (req, res) => {
  const b = bodyOf(req);
  res.json({ sent: await runReminderCheck(currentUser(res), text(b.date), text(b.time), b.reset === true) });
}));
