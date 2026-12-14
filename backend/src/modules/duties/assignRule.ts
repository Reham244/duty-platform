import { scopeFor } from "../../shared/access.js";
import type { AuthUser } from "../../shared/types.js";

// The part of an employee the rule needs.
export interface Assignee {
  id: number;
  authorityLevel: number;
  stageIds: number[];
}

export type Verdict = { ok: true } | { ok: false; reason: string };

const no = (reason: string): Verdict => ({ ok: false, reason });

// May this person assign a duty to that employee?
//  1. They need assign_duty_all, or assign_duty_stage.
//  2. With only the stage permission, the stage of the duty must be one of their stages,
//     and the employee must be linked to that stage. (Without a stage, they must share at least one.)
//  3. Their authority level must be higher than the employee's. Higher assigns to lower, never the reverse.
export function canAssign(actor: AuthUser, assignee: Assignee, stageId?: number): Verdict {
  const scope = scopeFor(actor, "assign_duty");
  if (!scope) return no("You are not allowed to assign duties.");
  if (actor.id === assignee.id) return no("You cannot assign a duty to yourself.");

  if (scope.kind === "stage") {
    if (stageId !== undefined) {
      if (!scope.stageIds.includes(stageId)) return no("You can only assign duties in your own stage.");
      if (!assignee.stageIds.includes(stageId)) return no("This employee is not linked to that stage.");
    } else if (!assignee.stageIds.some((s) => scope.stageIds.includes(s))) {
      return no("This employee is not in your stage.");
    }
  }

  if (actor.authorityLevel <= assignee.authorityLevel) {
    return no("You can only assign duties to employees below your level.");
  }
  return { ok: true };
}
