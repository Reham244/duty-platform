import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AuthUser } from "../../shared/types.js";
import { canAssign } from "./assignRule.js";

// Stages: 1 Foundation, 2 Elementary, 3 Middle & High
function user(over: Partial<AuthUser> & { id: number }): AuthUser {
  return {
    fullName: `Person ${over.id}`, role: "x", roleName: "X", stages: [], stageIds: [], permissions: [], authorityLevel: 10, ...over,
  };
}

const supervisor = user({ id: 2, authorityLevel: 40, permissions: ["assign_duty_all"] });
const head = user({ id: 4, authorityLevel: 60, stageIds: [2], permissions: ["assign_duty_stage"] });
const admin = user({ id: 1, authorityLevel: 100, permissions: ["assign_duty_all"] });
const teacher = (id: number, stageIds: number[]) => ({ id, authorityLevel: 10, stageIds });

describe("canAssign: permission and hierarchy", () => {
  it("a supervisor with assign_duty_all may assign any lower employee in any stage", () => {
    assert.equal(canAssign(supervisor, teacher(13, [2]), 1).ok, true);
  });

  it("an employee without the permission may not assign", () => {
    const v = canAssign(user({ id: 13 }), teacher(14, [2]), 2);
    assert.equal(v.ok, false);
  });

  it("nobody assigns to the same level or above", () => {
    assert.equal(canAssign(supervisor, { id: 9, authorityLevel: 40, stageIds: [] }, 1).ok, false);
    assert.equal(canAssign(supervisor, { id: 9, authorityLevel: 60, stageIds: [] }, 1).ok, false);
    assert.equal(canAssign(supervisor, { id: 9, authorityLevel: 100, stageIds: [] }, 1).ok, false);
  });

  it("nobody assigns to themselves", () => {
    assert.equal(canAssign(admin, { id: 1, authorityLevel: 0, stageIds: [] }, 1).ok, false);
  });

  it("the admin may assign anyone below", () => {
    assert.equal(canAssign(admin, { id: 2, authorityLevel: 40, stageIds: [] }, 3).ok, true);
  });
});

describe("canAssign: stage level", () => {
  it("a head of stage may assign an employee of the same stage", () => {
    assert.equal(canAssign(head, teacher(13, [2]), 2).ok, true);
  });

  it("not an employee linked only to another stage", () => {
    const v = canAssign(head, teacher(1, [1]), 2);
    assert.equal(v.ok, false);
  });

  it("not a duty in another stage, even for an employee of their own stage", () => {
    const v = canAssign(head, teacher(13, [1, 2]), 1);
    assert.equal(v.ok, false);
  });

  it("a specialist linked to all stages may be assigned in any stage the head leads", () => {
    assert.equal(canAssign(head, teacher(48, [1, 2, 3]), 2).ok, true);
  });

  it("without a stage, the employee must share at least one stage", () => {
    assert.equal(canAssign(head, teacher(13, [2, 3])).ok, true);
    assert.equal(canAssign(head, teacher(1, [1, 3])).ok, false);
  });

  it("a head of stage may not assign a supervisor-level employee", () => {
    assert.equal(canAssign(head, { id: 2, authorityLevel: 60, stageIds: [2] }, 2).ok, false);
  });
});
