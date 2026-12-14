import { query } from "../../db/pool.js";
import type { Scope } from "../../shared/access.js";

export interface StageRow {
  id: number;
  name: string;
}

export const listStages = (): Promise<StageRow[]> => query<StageRow>("SELECT id, name FROM stages WHERE is_active = TRUE ORDER BY id");

export async function stageByName(name: string): Promise<StageRow | undefined> {
  return (await query<StageRow>("SELECT id, name FROM stages WHERE name = ?", [name]))[0];
}

export async function stageNames(ids: number[]): Promise<string[]> {
  if (ids.length === 0) return [];
  return (await query<{ name: string }>("SELECT name FROM stages WHERE id IN (?) ORDER BY id", [ids])).map((r) => r.name);
}

// Turns "which stage does the screen ask for" into the stages the person may really reach.
// "all" means every stage they may reach. A stage outside their reach is replaced by their own stages.
export async function resolveStages(scope: Scope, requested: string): Promise<number[] | "all"> {
  if (requested === "all") return scope.kind === "all" ? "all" : scope.stageIds;
  const stage = await stageByName(requested);
  if (stage && (scope.kind === "all" || scope.stageIds.includes(stage.id))) return [stage.id];
  return scope.kind === "all" ? [] : scope.stageIds;
}
