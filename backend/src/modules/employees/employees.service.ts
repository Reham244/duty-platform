import { canAssign } from "../duties/assignRule.js";
import { scopeFor, requireScope } from "../../shared/access.js";
import { forbidden } from "../../shared/errors.js";
import type { AuthUser, Person } from "../../shared/types.js";
import { stageByName } from "../stages/stages.repo.js";
import { getAuthUser, listAuthUsers } from "./employees.repo.js";

// A person may see their own data. Others only with a view permission, and a stage-level
// viewer only for employees who share a stage with them.
export async function assertMayView(actor: AuthUser, targetId: number, base = "view_duties"): Promise<void> {
  if (actor.id === targetId) return;
  const scope = scopeFor(actor, base);
  if (!scope) throw forbidden("You can only see your own data.");
  if (scope.kind === "all") return;
  const target = await getAuthUser(targetId);
  if (!target || !target.stageIds.some((s) => scope.stageIds.includes(s))) {
    throw forbidden("This employee is not in your stage.");
  }
}

// The employees this person may assign duties to, for the Add duty form.
export async function assignableEmployees(actor: AuthUser, stageName: string): Promise<Person[]> {
  requireScope(actor, "assign_duty", "You are not allowed to assign duties.");
  const stage = stageName && stageName !== "all" ? await stageByName(stageName) : undefined;
  const everyone = await listAuthUsers();
  return everyone
    .filter((e) => canAssign(actor, e, stage?.id).ok)
    .map((e) => {
      const person: Person = { id: e.id, fullName: e.fullName, role: e.role };
      if (e.subject) person.subject = e.subject;
      return person;
    });
}
