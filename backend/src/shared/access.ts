import { forbidden } from "./errors.js";
import type { AuthUser } from "./types.js";

// What a person may reach with a permission: everything, or only some stages.
export type Scope = { kind: "all" } | { kind: "stage"; stageIds: number[] };

export const can = (user: AuthUser, permission: string): boolean => user.permissions.includes(permission);

export const canAny = (user: AuthUser, ...permissions: string[]): boolean => permissions.some((p) => can(user, p));

// Permissions come in pairs: base_all and base_stage. The wider one wins.
// For example scopeFor(user, "assign_duty") looks at assign_duty_all and assign_duty_stage.
export function scopeFor(user: AuthUser, base: string): Scope | null {
  if (can(user, `${base}_all`)) return { kind: "all" };
  if (can(user, `${base}_stage`)) return { kind: "stage", stageIds: user.stageIds };
  return null;
}

export function requireScope(user: AuthUser, base: string, message: string): Scope {
  const scope = scopeFor(user, base);
  if (!scope) throw forbidden(message);
  return scope;
}

export const inScope = (scope: Scope, stageId: number): boolean => scope.kind === "all" || scope.stageIds.includes(stageId);
