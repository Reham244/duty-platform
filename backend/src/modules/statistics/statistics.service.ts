import { requireScope } from "../../shared/access.js";
import { badRequest } from "../../shared/errors.js";
import { isDate } from "../../shared/dates.js";
import type { AuthUser, Coverage, StatRecord, StatsRow } from "../../shared/types.js";
import { personMap } from "../employees/employees.repo.js";
import { audit } from "../logs/logs.service.js";
import { resolveStages, stageNames } from "../stages/stages.repo.js";
import { coverageOf, loadRows, toRecord } from "./statistics.repo.js";

// The stage names the person may see statistics for.
async function stagesFor(actor: AuthUser, requested: string): Promise<string[] | "all"> {
  const scope = requireScope(actor, "view_statistics", "You are not allowed to see statistics.");
  const stages = await resolveStages(scope, requested);
  return stages === "all" ? "all" : stageNames(stages);
}

function checkDates(from: string, to: string): void {
  if (!isDate(from) || !isDate(to)) throw badRequest("Choose the dates.");
}

export async function records(actor: AuthUser, requested: string, from: string, to: string): Promise<StatRecord[]> {
  checkDates(from, to);
  const stages = await stagesFor(actor, requested);
  audit(actor, "stats.view", `Opened statistics details for ${stages === "all" ? "all stages" : stages.join(", ")}, ${from} to ${to}`, { requested, from, to });
  return (await loadRows(stages, from, to, 5000)).map(toRecord);
}

export async function coverage(actor: AuthUser, requested: string, from: string, to: string): Promise<Coverage> {
  checkDates(from, to);
  return coverageOf(await stagesFor(actor, requested), from, to);
}

// The totals per person: the same numbers the statistics engine gives.
export async function totals(actor: AuthUser, requested: string, from: string, to: string): Promise<StatsRow[]> {
  checkDates(from, to);
  const stages = await stagesFor(actor, requested);
  audit(actor, "stats.view", `Viewed statistics for ${stages === "all" ? "all stages" : stages.join(", ")}, ${from} to ${to}`, { requested, from, to });
  const rows = await loadRows(stages, from, to, 20000);
  const people = await personMap();
  const out = new Map<number, StatsRow>();

  const rowFor = (id: number): StatsRow | undefined => {
    let r = out.get(id);
    if (!r) {
      const person = people.get(id);
      if (!person) return undefined;
      r = { person, present: 0, late: 0, absent: 0, marked: 0, rate: 0, hours: 0, covered: 0, excused: 0 };
      out.set(id, r);
    }
    return r;
  };
  const count = (id: number, status: string, hours: number): void => {
    const r = rowFor(id);
    if (!r || (status !== "present" && status !== "late" && status !== "absent")) return;
    r[status] += 1;
    r.marked += 1;
    if (status !== "absent") r.hours += hours;
  };

  for (const d of rows) {
    if (d.substituteId === null) {
      count(d.employeeId, d.status, Number(d.hours));
      continue;
    }
    const cover = rowFor(d.substituteId);
    if (cover) cover.covered += 1;
    count(d.substituteId, d.substituteStatus ?? "unmarked", Number(d.hours));
    const excused = rowFor(d.employeeId);
    if (excused) excused.excused += 1;
  }
  const list = [...out.values()];
  list.forEach((r) => {
    r.rate = r.marked === 0 ? 0 : Math.round((r.present / r.marked) * 100);
  });
  return list.sort((a, b) => a.person.fullName.localeCompare(b.person.fullName));
}
