import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { can, canAny, inScope, requireScope, scopeFor } from "./access.js";
import { AppError } from "./errors.js";
import type { AuthUser } from "./types.js";

const user = (permissions: string[], stageIds: number[] = []): AuthUser => ({
  id: 1, fullName: "A", role: "x", roleName: "X", stages: [], stageIds, permissions, authorityLevel: 10,
});

describe("scopeFor", () => {
  it("the _all permission gives all stages", () => {
    assert.deepEqual(scopeFor(user(["mark_attendance_all"]), "mark_attendance"), { kind: "all" });
  });

  it("the _stage permission gives the person's stages", () => {
    assert.deepEqual(scopeFor(user(["mark_attendance_stage"], [2, 3]), "mark_attendance"), { kind: "stage", stageIds: [2, 3] });
  });

  it("the wider permission wins when both exist", () => {
    assert.deepEqual(scopeFor(user(["x_all", "x_stage"], [2]), "x"), { kind: "all" });
  });

  it("no permission gives no scope", () => {
    assert.equal(scopeFor(user([]), "mark_attendance"), null);
  });
});

describe("requireScope, inScope and can", () => {
  it("requireScope refuses with a 403", () => {
    assert.throws(() => requireScope(user([]), "mark_attendance", "No."), (e: unknown) => e instanceof AppError && e.status === 403);
  });

  it("inScope checks the stage", () => {
    assert.equal(inScope({ kind: "all" }, 9), true);
    assert.equal(inScope({ kind: "stage", stageIds: [2] }, 2), true);
    assert.equal(inScope({ kind: "stage", stageIds: [2] }, 1), false);
  });

  it("can and canAny read the permission list", () => {
    const u = user(["a", "b"]);
    assert.equal(can(u, "a"), true);
    assert.equal(can(u, "c"), false);
    assert.equal(canAny(u, "c", "b"), true);
    assert.equal(canAny(u), false);
  });
});
