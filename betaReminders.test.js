// Run: node --test betaReminders.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createBetaReminders } from "./betaReminders.js";

const ADDRESS = "https://beta.example/functions/v1/ea-import/secret-key";
const T = Date.parse("2026-12-28T12:00:00Z");
const iso = (hours) => new Date(T + hours * 3600000).toISOString();

// A small stand-in for the beta: one record per reminder, due six hours ahead.
function setup(t, { deadline = 10, on = true } = {}) {
  const s = { hour: 0, deadline, on, row: null, posts: [], edits: [], asks: [], lose: null, fail: null, lines: [] };
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    const b = JSON.parse(init.body), target = iso(s.deadline), lose = s.lose === (b.result || b.action);
    s.asks.push([String(url), b.result || b.action]);
    let out = { ok: true };
    if (b.action === "due") {
      const base = { season: 88, week: 11, kind: "deadline", target, text: `by ${target} in #schedule` };
      const free = !s.row || s.row.status === "failed" || (s.row.status === "sending" && s.row.claim === b.run);
      const due = free && s.hour >= s.deadline - 6 && s.hour < s.deadline;
      const moved = s.row?.status === "sent" && s.row.message_id && s.row.target !== target;
      out = { reminders: !s.on ? [] : due ? [base] : moved ? [{ ...base, edit: { message_id: s.row.message_id, channel_id: "1" } }] : [] };
    } else if (b.action === "claim") {
      const go = !s.row || s.row.status === "failed" || s.row.claim === b.run;
      if (go) s.row = { status: "sending", claim: b.run, target };
      out = { go };
    } else if (["edited", "gone"].includes(b.result)) Object.assign(s.row, b.result === "gone" ? { message_id: null } : { target: b.target });
    else if (s.row.status === "sending" && s.row.claim === b.run) Object.assign(s.row, { status: b.result, message_id: b.message_id });
    if (lose) { s.lose = null; throw new Error("network"); }
    return Response.json(out);
  };
  const discord = {
    send: async (ch, text) => { if (s.fail) { const e = s.fail; s.fail = null; if (e.posted) s.posts.push(text); throw e; } s.posts.push(text); return "123456"; },
    edit: async (ch, id, text) => { if (s.fail) { const e = s.fail; s.fail = null; throw e; } s.edits.push(text); },
  };
  s.bot = (o = {}) => createBetaReminders({ address: ADDRESS, channelId: "1", scheduleChannelId: "2", discord, log: { log() {}, warn: (l) => s.lines.push(l) }, ...o });
  return s;
}

test("it is off without a channel or a usable address", async (t) => {
  const s = setup(t);
  for (const o of [{ channelId: undefined }, { channelId: " " }, { address: undefined }, { address: "https://x.test/other/secret-key" }, { address: "http://x.test/ea-import/secret-key" }]) {
    const b = s.bot(o);
    assert.equal(b.enabled, false);
    await b.check();
  }
  assert.equal(s.asks.length, 0);
  assert.ok(!s.lines.join().includes("secret-key"));
});

test("a due reminder posts once, and links the schedule channel", async (t) => {
  const s = setup(t), b = s.bot();
  await b.check(); assert.equal(s.posts.length, 0);
  s.hour = 4;
  await Promise.all([b.check(), b.check()]); await b.check(); await s.bot().check();
  assert.equal(s.posts.length, 1); assert.match(s.posts[0], /in <#2>/); assert.equal(s.row.status, "sent");
  assert.equal(s.asks[0][0], "https://beta.example/functions/v1/deadline-reminders/secret-key");
});

test("a preview posts nothing", async (t) => {
  const s = setup(t, { on: false }); s.hour = 5;
  await s.bot().check(); assert.equal(s.posts.length, 0);
});

test("moved earlier posts sooner, moved later waits", async (t) => {
  const s = setup(t), b = s.bot();
  s.deadline = 5; await b.check(); assert.equal(s.posts.length, 1);
  const u = setup(t), c = u.bot();
  u.deadline = 30; u.hour = 5; await c.check(); assert.equal(u.posts.length, 0);
  u.hour = 24; await c.check(); assert.equal(u.posts.length, 1);
});

test("moved after posting corrects the same message", async (t) => {
  const s = setup(t), b = s.bot(); s.hour = 5;
  await b.check();
  s.deadline = 30; await b.check(); s.hour = 25; await b.check(); await s.bot().check();
  assert.equal(s.posts.length, 1); assert.deepEqual(s.edits, [`by ${iso(30)} in <#2>`]);
  s.deadline = 40; s.fail = Object.assign(new Error("Unknown Message"), { code: 10008, status: 404 });
  await b.check(); await b.check(); assert.equal(s.row.message_id, null); assert.equal(s.posts.length, 1);
});

for (const lose of ["due", "claim", "sent"]) test(`a lost ${lose} answer never doubles or drops the post`, async (t) => {
  const s = setup(t), b = s.bot(); s.hour = 5; s.lose = lose;
  await b.check(); await b.check(); await b.check();
  assert.equal(s.posts.length, 1); assert.equal(s.row.status, "sent");
});

test("a refusal is tried again, an unclear failure is not", async (t) => {
  const s = setup(t), b = s.bot(); s.hour = 5;
  s.fail = Object.assign(new Error("Missing Access"), { status: 403, code: 50001 });
  await b.check(); assert.equal(s.row.status, "failed"); await b.check(); assert.equal(s.posts.length, 1);
  const u = setup(t), c = u.bot(); u.hour = 5;
  u.fail = Object.assign(new Error("socket hang up"), { posted: true });
  await c.check(); await c.check(); await u.bot().check();
  assert.equal(u.posts.length, 1); assert.equal(u.row.status, "unsure");
  u.row = null; // staff chose Send again
  await c.check(); assert.equal(u.posts.length, 2); assert.equal(u.row.status, "sent");
});

test("a restart after claiming does not post again", async (t) => {
  const s = setup(t); s.hour = 5; s.row = { status: "sending", claim: "old-run", target: iso(10) };
  await s.bot().check(); assert.equal(s.posts.length, 0);
});
