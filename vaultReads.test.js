// Run: node --test vaultReads.test.js
// vault.js and fantasyStore.js against a small stand-in for the Vault's API.
import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID = "app";
process.env.BASE44_SERVER_URL = process.env.BASE44_BASE = "https://vault.test";
process.env.BASE44_TOKEN = "t".repeat(40);
delete process.env.VAULT_REUSE_READS;

const calls = [];
let authorized = null;
globalThis.fetch = async (url, init = {}) => {
  const { pathname, search } = new URL(url);
  const auth = init.headers?.Authorization;
  calls.push(`${init.method || "GET"} ${pathname.split("/api/apps/app/")[1]}${search}`);
  if (auth !== `Bearer ${process.env.BASE44_TOKEN}`) return new Response("{}", { status: 401 });
  authorized = auth;
  if (pathname.endsWith("/changes")) return Response.json({ tables: { Game: "1", VegasLine: "1", Player: "1" } });
  if ((init.method || "GET") !== "GET") return Response.json({});
  return Response.json([{ id: "1", team_abbrName: "AZ" }]);
};
const { list, updateEntity, invokeFunction } = await import("./vault.js");
const { getPlayers } = await import("./fantasyStore.js");
const count = (text) => calls.filter((c) => c.includes(text)).length;

test("a polling read is downloaded once; the change check signs in", async () => {
  const first = await list("Game", {}, { reuse: true });
  assert.deepEqual(await list("Game", {}, { reuse: true }), first);
  assert.ok(authorized);
  assert.equal(count("GET entities/Game"), 1);
  assert.ok(!calls.some((c) => c.includes("reuse")));
});
test("different filters are kept apart", async () => {
  await list("Game", { season_number: 88 }, { reuse: true });
  assert.equal(count("GET entities/Game?season_number=88"), 1);
});
test("reads that didn't opt in are always live", async () => {
  const before = count("GET entities/Game");
  await list("Game"); await list("Game");
  assert.equal(count("GET entities/Game"), before + 2);
});
test("updates and Vault functions make the next polling read live", async () => {
  const lines = () => list("VegasLine", { status: "open" }, { reuse: true });
  await lines(); await lines(); assert.equal(count("GET entities/VegasLine"), 1);
  await updateEntity("VegasLine", "1", { a: 1 });
  await lines(); assert.equal(count("GET entities/VegasLine"), 2);
  await invokeFunction("settleVegasLine", { line_id: "1" });
  await lines(); assert.equal(count("GET entities/VegasLine"), 3);
});
test("fantasy reads of big tables are reused after their own cache runs out", async (t) => {
  await getPlayers("M27");
  const real = Date.now, later = real() + 11 * 60_000;
  Date.now = () => later; t.after(() => { Date.now = real; });
  await getPlayers("M27");
  assert.equal(count("GET entities/Player"), 1);
});
test("recap art is bytes when the Vault has a picture, otherwise null", async () => {
  const { getRecapArt } = await import("./vault.js");
  const player = { madden_roster_id: 55, player_fullName: "Jo Test" }, real = globalThis.fetch;
  try {
    const seen = [];
    globalThis.fetch = async (url) => { seen.push(url); return new Response("jpg", { headers: { "content-type": "image/jpeg" } }); };
    assert.equal(String(await getRecapArt(player)), "jpg");
    assert.ok(seen[0].endsWith("/recap-art/55?player=Jo%20Test"));
    for (const [header, spot] of [["0.5 0 1.4", { x: 0.5, y: 0, zoom: 1.4 }], ["0.5 0", undefined], ["2 0 1", undefined]]) {
      globalThis.fetch = async () => new Response("jpg", { headers: { "content-type": "image/jpeg", "x-card-spot": header } });
      assert.deepEqual((await getRecapArt(player)).spot, spot);
    }
    assert.equal(await getRecapArt({}), null);
    for (const reply of [() => Response.json({}, { status: 404 }), () => Response.json([]), () => { throw new Error("offline"); }]) {
      globalThis.fetch = async () => reply();
      assert.equal(await getRecapArt(player), null);
    }
  } finally { globalThis.fetch = real; }
});
