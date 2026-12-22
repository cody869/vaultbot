// Run: node --test scheduleParser.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { parseScheduleMessage, leagueClock, FAIR_SIM_TEXT } from "./scheduleParser.js";

const status = (text) => parseScheduleMessage(text, new Date("2026-12-22T23:27:00Z")).status;

test("fair sim posts seen in #schedule", () => {
  for (const text of [
    "<:LAC:750569756431613952> <:KC:750571627393319012> FS",
    "Week 13 <:ARI:750591220191068194> <:NO:750575179603902545>  fair sim",
    "Week 13 <:NE:750578023203340309> v<:WAS:750585231374811238>  FS",
    "<:TEN:750596309135917177> <:PIT:750596359295467543> Fair Sim (I’m not free tonight and he wasn’t free last night)",
    "Week 12 <:PIT:750596359295467543> <:DEN:750577365972942848> Fair sim (our schedules couldn’t align)",
  ]) {
    const p = parseScheduleMessage(text);
    assert.equal(p.status, "fair_sim", text);
    assert.equal(p.timeText, FAIR_SIM_TEXT);
  }
  assert.equal(parseScheduleMessage("Week 13 fair sim").weekNumber, 13);
});

test("undecided fair sims need review", () => {
  for (const text of ["9pm est or FS", "FS or FW", "Sat afternoon or FS", "fair sim or Sunday"]) {
    assert.equal(status(text), "needs_review", text);
  }
});

test("other posts are unchanged", () => {
  assert.equal(status("9 pm est"), "scheduled");
  assert.equal(status("FW"), "forfeit");
  assert.equal(status("Sat afternoon ish"), "needs_review");
  assert.equal(status("fs man"), "needs_review");
});

test("leagueClock is Eastern", () => {
  assert.deepEqual(leagueClock(new Date("2026-12-23T04:05:00Z")), { day: "Tuesday", hour24: 23, minute: 5, timezone: "EST" });
  assert.equal(leagueClock(new Date("2026-12-22T05:10:00Z")).hour24, 0);
});
