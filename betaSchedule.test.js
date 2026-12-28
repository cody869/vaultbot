// Run: node --test betaSchedule.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createBetaSchedule } from "./betaSchedule.js";

const ADDRESS = "https://beta.example/functions/v1/ea-import/secret-key";
function setup(t, reply = () => new Response("{}")) {
  const lines = [], sent = [];
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => { sent.push([String(url), JSON.parse(init.body)]); return reply(); };
  return { lines, sent, make: (url = ADDRESS) => createBetaSchedule(url, { retryMs: 1, log: { warn: (l) => lines.push(l) } }) };
}

test("a post goes to the schedule address with the same key", async (t) => {
  const s = setup(t), beta = s.make();
  assert.equal(beta.send([{ id: "1" }]), undefined);
  await beta.idle();
  assert.deepEqual(s.sent, [["https://beta.example/functions/v1/schedule-posts/secret-key", { posts: [{ id: "1" }] }]]);
});

test("nothing is read or sent without a usable address", async (t) => {
  const s = setup(t);
  for (const url of [null, "", "https://beta.example/other/secret-key"]) {
    const beta = s.make(url);
    beta.send([{ id: "1" }]);
    await beta.catchUp(() => assert.fail("should not read"));
    await beta.idle();
  }
  assert.equal(s.sent.length, 0);
  assert.equal(s.lines.length, 1);
  assert.ok(!s.lines.join().includes("secret-key"));
});

test("catch-up sends recent posts, and a failed read or a refusal is only logged", async (t) => {
  const s = setup(t, () => new Response("Unauthorized", { status: 401 })), beta = s.make();
  await beta.catchUp(async () => [{ id: "1" }, { id: "2" }]);
  await beta.idle();
  await beta.catchUp(async () => { throw new Error("Base44 is down"); });
  await beta.catchUp(async () => []);
  assert.equal(s.sent.length, 1);
  assert.equal(s.lines.length, 2);
  assert.match(s.lines[0], /^\[SCHEDULE\] beta copy of 2 schedule posts failed: 401/);
  assert.ok(!s.lines.join().includes("secret-key"));
});
