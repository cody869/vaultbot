// Run: node --test betaExport.test.js
import test from "node:test";
import assert from "node:assert/strict";
import { createBetaExport } from "./betaExport.js";

const SECRET = "https://beta.example/ea-import/secret-key";
function setup(t, reply, options = {}) {
  const lines = [], sent = [];
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  globalThis.fetch = async (url, init) => {
    sent.push([String(url), init.body]);
    return reply(sent.length, init);
  };
  const log = { warn: (line) => lines.push(line) };
  return { lines, sent, make: (url = SECRET) => createBetaExport(url, { retryMs: 1, log, ...options }) };
}
const ok = () => new Response("{}");

test("copies go one at a time, in order, without the export waiting", async (t) => {
  let active = 0, most = 0;
  const s = setup(t, async () => {
    most = Math.max(most, ++active);
    await new Promise((r) => setTimeout(r, 5));
    active--;
    return ok();
  });
  const beta = s.make();
  for (const n of ["1", "2", "3"]) assert.equal(beta.send("/x", n), undefined);
  assert.equal(s.sent.length, 1);
  await beta.idle();
  assert.deepEqual(s.sent, ["1", "2", "3"].map((n) => [SECRET, n]));
  assert.equal(most, 1);
  beta.send("/x", "4");
  await beta.idle();
  assert.equal(s.sent.length, 4);
});

test("unset or unusable addresses send nothing", async (t) => {
  const s = setup(t, ok);
  for (const url of [undefined, "", " ", "secret-key", "http://beta.example/secret-key"]) {
    const beta = createBetaExport(url, { log: { warn: (l) => s.lines.push(l) } });
    beta.send("/x", "1");
    await beta.idle();
  }
  assert.equal(s.sent.length, 0);
  assert.equal(s.lines.length, 2);
  assert.ok(!s.lines.join().includes("secret-key"));
});

test("server errors retry; one refused export does not stop the others", async (t) => {
  const s = setup(t, (n) => n === 1 ? new Response("busy", { status: 503 }) : n === 3 ? new Response("bad week", { status: 409 }) : ok());
  const beta = s.make();
  for (const n of ["1", "2", "3"]) beta.send("/x", n);
  await beta.idle();
  assert.deepEqual(s.sent.map((r) => r[1]), ["1", "1", "2", "3"]);
  assert.match(s.lines.join(), /409 bad week/);
});

test("a dead beta or replaced address drops the queue and never logs the address", async (t) => {
  for (const reply of [
    () => { throw new TypeError(`cannot reach ${SECRET}`, { cause: { code: "ECONNREFUSED" } }); },
    () => new Response("Unauthorized", { status: 401 }),
    (_, init) => new Promise((_, no) => init.signal.addEventListener("abort", () => no(init.signal.reason))),
  ]) {
    const s = setup(t, reply, { timeoutMs: 20 });
    const beta = s.make();
    // Unref'd timeout signals alone would not keep the test process alive.
    const alive = setInterval(() => {}, 10);
    for (let i = 0; i < 5; i++) beta.send("/x", String(i));
    await beta.idle();
    clearInterval(alive);
    assert.ok(s.sent.every((r) => r[1] === "0"));
    assert.match(s.lines.join(), /skipped 4 more/);
    assert.ok(!s.lines.join().includes("secret-key"));
  }
});
