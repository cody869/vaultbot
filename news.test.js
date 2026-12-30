// Run: node --test news.test.js
import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID ||= "test";
const { tick } = await import("./news.js");

test("edits and take-downs reach an article posted since the last restart", async (t) => {
  let now = Date.parse("2026-12-30T12:00:00Z");
  t.mock.method(Date, "now", () => now);
  const row = { id: "a1", status: "published", title: "First", body: "x", category: "Recap", published_at: "2026-12-30T11:59:00Z", allow_discussion: false };
  const quiet = { ...row, id: "a2", status: "archived", discord_message_id: "skipped-backfill" };
  const rows = [row, quiet];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const u = new URL(url), id = u.pathname.split("/").pop();
    const hit = rows.find((r) => r.id === id);
    if (init.method && init.method !== "GET" && hit) Object.assign(hit, JSON.parse(init.body));
    return new Response(JSON.stringify(hit ?? rows), { status: 200, headers: { "content-type": "application/json" } });
  });
  const calls = [], ID = "1587333261171101749";
  let gone = false;
  const messages = {
    fetch: async () => ({ edit: async (m) => calls.push(["edit", m.content.split("\n").find((l) => l.startsWith("# "))]) }),
    delete: async (id) => { calls.push(["delete", id]); if (gone) throw Object.assign(new Error("Unknown Message"), { code: 10008 }); },
  };
  const client = { channels: { fetch: async () => ({ isTextBased: () => true, messages, send: async (m) => { calls.push(["send", m.content.split("\n").find((l) => l.startsWith("# "))]); return { id: ID, url: "u" }; } }) } };
  const next = async () => { now += 400_000; await tick(client); return calls.splice(0); };

  assert.deepEqual(await next(), [["send", "# First"]]);
  assert.deepEqual(await next(), [], "posted once");
  row.title = "Second";
  assert.deepEqual(await next(), [["edit", "# Second"]]);
  assert.deepEqual(await next(), [], "edited once");
  row.title = "Third";
  assert.deepEqual(await next(), [["edit", "# Third"]], "a later edit also goes through");
  row.status = "archived"; gone = true;
  assert.deepEqual(await next(), [["delete", ID]]);
  assert.equal(row.discord_message_id, "removed");
  assert.deepEqual(await next(), [], "removed once, even if already deleted by hand");
  row.status = "published"; row.title = "Fourth";
  assert.deepEqual(await next(), [], "putting it back does not post again");
});
