import { run, withTransaction } from "../../db/pool.js";
import { audit, logSystem } from "../logs/logs.service.js";
import type { SyncPayload, SyncResult } from "./lmsPayload.js";

// Receives people, stages and courses from the main LMS.
//  - A NEW employee gets the duty role mapped from their LMS role (lms_role_mappings), once.
//  - An EXISTING employee's profile, active flag and LMS role key are updated, but their roles are NEVER touched:
//    role changes made in the Duty module stay local.
//  - The course links that came from the LMS are replaced by the ones sent. Manual links stay.
export async function syncFromLms(payload: SyncPayload): Promise<SyncResult> {
  const runId = (await run("INSERT INTO sync_runs (source, status) VALUES ('lms', 'running')")).insertId;
  try {
    const result = await withTransaction(async (tx): Promise<SyncResult> => {
      const warnings: string[] = [];

      for (const s of payload.stages) {
        await tx.run(
          `INSERT INTO stages (external_id, name, is_active) VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), is_active = VALUES(is_active)`,
          [s.externalId, s.name, s.active],
        );
      }
      const stageIds = new Map(
        (await tx.query<{ id: number; externalId: string }>("SELECT id, external_id AS externalId FROM stages WHERE external_id IS NOT NULL")).map(
          (r) => [r.externalId, r.id] as const,
        ),
      );

      let courses = 0;
      for (const c of payload.courses) {
        const stageId = stageIds.get(c.stageExternalId);
        if (stageId === undefined) {
          warnings.push(`Course ${c.code}: unknown stage ${c.stageExternalId}, skipped.`);
          continue;
        }
        await tx.run(
          `INSERT INTO courses (external_id, code, name, subject, stage_id, is_active) VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE code = VALUES(code), name = VALUES(name), subject = VALUES(subject),
                                   stage_id = VALUES(stage_id), is_active = VALUES(is_active)`,
          [c.externalId, c.code, c.name, c.subject, stageId, c.active],
        );
        courses += 1;
      }
      const courseIds = new Map(
        (await tx.query<{ id: number; externalId: string }>("SELECT id, external_id AS externalId FROM courses WHERE external_id IS NOT NULL")).map(
          (r) => [r.externalId, r.id] as const,
        ),
      );

      const mappings = new Map(
        (await tx.query<{ key: string; roleId: number }>("SELECT lms_role_key AS `key`, role_id AS roleId FROM lms_role_mappings")).map(
          (r) => [r.key, r.roleId] as const,
        ),
      );
      const defaultRole = (await tx.query<{ id: number }>("SELECT id FROM roles WHERE code = 'employee'"))[0]?.id;

      let created = 0;
      let updated = 0;
      for (const e of payload.employees) {
        const found = (await tx.query<{ id: number }>("SELECT id FROM employees WHERE external_id = ?", [e.externalId]))[0];
        let employeeId: number;
        if (found) {
          employeeId = found.id;
          await tx.run(
            `UPDATE employees SET employee_code = ?, full_name = ?, email = ?, job_title = ?, department = ?, subject = ?,
                                  lms_role_key = ?, is_active = ?, last_synced_at = NOW()
             WHERE id = ?`,
            [e.code, e.fullName, e.email, e.jobTitle, e.department, e.subject, e.lmsRole, e.active, employeeId],
          );
          updated += 1;
        } else {
          employeeId = (
            await tx.run(
              `INSERT INTO employees (external_id, employee_code, full_name, email, job_title, department, subject, lms_role_key, is_active, last_synced_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
              [e.externalId, e.code, e.fullName, e.email, e.jobTitle, e.department, e.subject, e.lmsRole, e.active],
            )
          ).insertId;
          created += 1;
          // The first and only time the LMS decides the role.
          const roleId = (e.lmsRole ? mappings.get(e.lmsRole) : undefined) ?? defaultRole;
          if (roleId === undefined) warnings.push(`Employee ${e.code}: no role could be assigned.`);
          else await tx.run("INSERT INTO employee_roles (employee_id, role_id, source, assigned_by) VALUES (?, ?, 'lms', NULL)", [employeeId, roleId]);
        }

        if (e.courseExternalIds !== null) {
          await tx.run("DELETE FROM employee_courses WHERE employee_id = ? AND source = 'lms'", [employeeId]);
          for (const externalId of e.courseExternalIds) {
            const courseId = courseIds.get(externalId);
            if (courseId === undefined) {
              warnings.push(`Employee ${e.code}: unknown course ${externalId}, skipped.`);
              continue;
            }
            await tx.run("INSERT IGNORE INTO employee_courses (employee_id, course_id, source) VALUES (?, ?, 'lms')", [employeeId, courseId]);
          }
        }
      }
      return { stages: payload.stages.length, courses, employeesCreated: created, employeesUpdated: updated, warnings };
    });

    await run(
      "UPDATE sync_runs SET status = 'success', finished_at = NOW(), employees_created = ?, employees_updated = ?, courses_synced = ?, message = ? WHERE id = ?",
      [result.employeesCreated, result.employeesUpdated, result.courses, `${result.warnings.length} warnings`, runId],
    );
    logSystem("info", "sync", `LMS sync finished: ${result.employeesCreated} employees created, ${result.employeesUpdated} updated, ${result.courses} courses`);
    audit(null, "sync.lms", `LMS sync: ${result.employeesCreated} employees created, ${result.employeesUpdated} updated, ${result.courses} courses, ${result.warnings.length} warnings`, result);
    return result;
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unknown error";
    await run("UPDATE sync_runs SET status = 'failed', finished_at = NOW(), message = ? WHERE id = ?", [message.slice(0, 500), runId]);
    logSystem("error", "sync", `LMS sync failed: ${message}`);
    throw e;
  }
}
