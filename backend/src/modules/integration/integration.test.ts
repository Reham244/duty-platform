import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keyMatches } from "../../shared/apiKey.js";
import { AppError } from "../../shared/errors.js";
import { parsePayload } from "./lmsPayload.js";

describe("keyMatches", () => {
  it("accepts only the exact key", () => {
    assert.equal(keyMatches("secret-123", "secret-123"), true);
    assert.equal(keyMatches("secret-124", "secret-123"), false);
    assert.equal(keyMatches("secret", "secret-123"), false);
  });

  it("refuses when no key is configured or sent", () => {
    assert.equal(keyMatches(undefined, "secret-123"), false);
    assert.equal(keyMatches("secret-123", ""), false);
    assert.equal(keyMatches("", ""), false);
  });
});

describe("parsePayload (data from the LMS)", () => {
  const good = {
    stages: [{ externalId: "S1", name: "Foundation" }],
    courses: [{ externalId: "C1", code: "FND-MATH", name: "Math", stageExternalId: "S1" }],
    employees: [{ externalId: "E1", code: "E0001", fullName: "Ada", email: "ada@example.com", lmsRole: "LMS_TEACHER", courseExternalIds: ["C1"] }],
  };

  it("accepts a valid payload and fills the defaults", () => {
    const p = parsePayload(good);
    assert.equal(p.stages[0]?.active, true);
    assert.equal(p.courses[0]?.subject, null);
    assert.deepEqual(p.employees[0]?.courseExternalIds, ["C1"]);
  });

  it("keeps the course links unchanged when they are not sent", () => {
    const p = parsePayload({ employees: [{ externalId: "E1", code: "E1", fullName: "A", email: "a@x.com" }] });
    assert.equal(p.employees[0]?.courseExternalIds, null);
  });

  it("refuses an employee without an email", () => {
    assert.throws(
      () => parsePayload({ employees: [{ externalId: "E1", code: "E1", fullName: "A" }] }),
      (e: unknown) => e instanceof AppError && e.status === 400 && e.message.includes("employees[0]"),
    );
  });

  it("refuses something that is not an object", () => {
    assert.throws(() => parsePayload("hello"), (e: unknown) => e instanceof AppError && e.status === 400);
  });
});
