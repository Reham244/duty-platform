import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, eachDay, isDate, isTime, localDate, minutes, weekdayOf } from "./dates.js";

describe("dates", () => {
  it("weekdays count from Sunday = 0", () => {
    assert.equal(weekdayOf("2026-10-04"), 0); // a Sunday
    assert.equal(weekdayOf("2026-10-07"), 3); // a Wednesday
    assert.equal(weekdayOf("2026-10-10"), 6); // a Saturday
  });

  it("addDays crosses month and year ends", () => {
    assert.equal(addDays("2026-10-31", 1), "2026-11-01");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  });

  it("eachDay lists every date, inclusive", () => {
    assert.deepEqual(eachDay("2026-10-04", "2026-10-06"), ["2026-10-04", "2026-10-05", "2026-10-06"]);
    assert.deepEqual(eachDay("2026-10-06", "2026-10-04"), []);
  });

  it("minutes turns a time into minutes since midnight", () => {
    assert.equal(minutes("12:35"), 755);
    assert.equal(minutes("00:00"), 0);
  });

  it("isDate and isTime check the format", () => {
    assert.equal(isDate("2026-10-07"), true);
    assert.equal(isDate("07/10/2026"), false);
    assert.equal(isTime("08:05"), true);
    assert.equal(isTime("8:05"), false);
  });

  it("localDate uses the local calendar day", () => {
    assert.equal(localDate(new Date(2026, 9, 7, 23, 59)), "2026-10-07");
  });
});
