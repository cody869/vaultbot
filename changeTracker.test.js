// Run: node --test changeTracker.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createChangeTracker } from "./changeTracker.js";

const MIN = 60_000;
function rig(options = {}) {
  const s = { t: 1_000_000, checks: 0, loads: 0, stamp: "1", reply: null, lines: [] };
  const log = { log: (l) => s.lines.push(l), warn: (l) => s.lines.push(l) };
  const tracker = createChangeTracker({ now: () => s.t, log, ...options });
  tracker.setSource(async () => {
    s.checks++;
    return s.reply ? s.reply() : { status: 200, body: { tables: { Game: s.stamp, Player: "p" } } };
  });
  s.read = (key = "k", entity = "Game") => tracker.read(entity, key, async () => [{ id: ++s.loads }]);
  return Object.assign(s, { tracker });
}

test("an unchanged table is downloaded once", async () => {
  const s = rig();
  for (let i = 0; i < 60; i++) { assert.deepEqual(await s.read(), [{ id: 1 }]); s.t += MIN; }
  assert.equal(s.loads, 1);
  assert.equal(s.checks, 60);
});
test("a changed table is downloaded again", async () => {
  const s = rig();
  await s.read(); s.stamp = "2"; s.t += MIN;
  assert.deepEqual(await s.read(), [{ id: 2 }]);
  s.t += MIN; await s.read();
  assert.equal(s.loads, 2);
});
test("watchers reading together share one check", async () => {
  const s = rig();
  await Promise.all([s.read("a"), s.read("b"), s.read("c", "Player")]);
  assert.equal(s.checks, 1);
  assert.equal(s.loads, 3);
});
test("callers can change their rows without affecting the next read", async () => {
  const s = rig();
  (await s.read())[0].id = "changed";
  (await s.read())[0].id = "changed again";
  assert.deepEqual(await s.read(), [{ id: 1 }]);
});
test("the bot's own write makes the next read live, for that table only", async () => {
  const s = rig();
  await s.read(); await s.read("p", "Player");
  s.tracker.forget("Game");
  await s.read("p", "Player"); assert.equal(s.loads, 2);
  await s.read(); assert.equal(s.loads, 3);
});
test("a read already under way during a write is not kept", async () => {
  const s = rig();
  let finish; const slow = new Promise((r) => { finish = r; });
  const first = s.tracker.read("Game", "k", () => slow);
  await new Promise((r) => setImmediate(r));
  s.tracker.forget("Game"); finish([{ id: "old" }]);
  await first;
  assert.deepEqual(await s.read(), [{ id: 1 }]);
});
test("a change during a download causes one more download, never a missed one", async () => {
  const s = rig();
  await s.tracker.read("Game", "k", async () => { s.stamp = "2"; return [{ id: "either" }]; });
  s.t += MIN;
  assert.deepEqual(await s.read(), [{ id: 1 }]);
});
test("no usable change check means live reads, then recovery", async () => {
  const bad = [
    () => { throw new Error("network"); }, () => ({ status: 502, body: null }), () => ({ status: 404, body: {} }),
    () => ({ status: 200, body: null }), () => ({ status: 200, body: { tables: [] } }), () => ({ status: 200, body: { tables: { Game: 5 } } }),
  ];
  for (const reply of bad) {
    const s = rig();
    await s.read(); s.reply = reply; s.t += MIN;
    await s.read(); await s.read();
    assert.equal(s.loads, 3);
    s.reply = null; s.t += 10 * MIN;
    await s.read(); const n = s.loads; await s.read();
    assert.equal(s.loads, n);
  }
});
test("an unsupported Vault is asked every ten minutes and logged once", async () => {
  const s = rig(); s.reply = () => ({ status: 404, body: null });
  for (let i = 0; i < 20; i++) { await s.read(); s.t += MIN; }
  assert.equal(s.checks, 2);
  assert.equal(s.lines.length, 1);
});
test("tables the Vault doesn't list are always read live", async () => {
  const s = rig();
  await s.read("x", "Other"); await s.read("x", "Other");
  assert.equal(s.loads, 2);
});
test("a failed download is not kept", async () => {
  const s = rig();
  await assert.rejects(s.tracker.read("Game", "k", async () => { throw new Error("down"); }), /down/);
  assert.deepEqual(await s.read(), [{ id: 1 }]);
});
test("everything is read again daily, and the off switch works", async () => {
  const s = rig();
  await s.read(); s.t += 24 * 60 * MIN; await s.read();
  assert.equal(s.loads, 2);
  const off = rig({ enabled: false });
  await off.read(); await off.read();
  assert.equal(off.loads, 2); assert.equal(off.checks, 0);
});
