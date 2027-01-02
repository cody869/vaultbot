import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID ??= "test";

const { renderPowerCard, powerTeams, powerPeriod, biggestMove, describePower } = await import("./powerCard.js");
const { TEAMS } = await import("./teamLogos.js");

const size = (png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
const row = (rank, team_name, x = {}) => ({ rank, previous_rank: rank, team_name, display_name: "Owner", username: "owner@example.com", record: "8-5", point_diff_per_game: 1.5, ...x });
const league = Object.values(TEAMS).map((t, i) => row(i + 1, `Some City ${t.name}`));

test("the card draws the whole league, and draws the same rankings only once", async () => {
  const data = { week: "Season 88 — Week 14", rows: league };
  const png = await renderPowerCard(data);
  assert.deepEqual(size(png), [2160, 2700]);
  assert.equal(await renderPowerCard(data), png);
  assert.notEqual(await renderPowerCard({ ...data, rows: league.map((r, i) => (i ? r : { ...r, record: "9-5" })) }), png);
});

test("every team is matched to its logo", () => {
  assert.equal(new Set(powerTeams(league).map((t) => t.abbr)).size, 32);
  assert.ok(powerTeams(league).every((t) => TEAMS[t.abbr]));
});

test("missing data and a first week with no previous rank still draw", async () => {
  const rows = [row(1, "Detroit Lions", { previous_rank: null, point_diff_per_game: null, record: null, display_name: null }), row(2, null), row(3, "Nobody <&> Knows")];
  assert.deepEqual(powerTeams(rows).map((t) => t.moved), [null, 0, 0]);
  assert.deepEqual(size(await renderPowerCard({ week: null, rows })), [2160, 2700]);
});

test("an email address is never shown as the owner", () => {
  const [a, b] = powerTeams([row(1, "Detroit Lions", { display_name: null }), row(2, "Chicago Bears", { display_name: "me@example.com" })]);
  assert.equal(a.owner, "Unknown member");
  assert.equal(b.owner, "Unknown member");
});

test("movers, period and description read correctly", () => {
  const t = powerTeams([row(1, "A Lions", { previous_rank: 3 }), row(2, "B Bears", { previous_rank: 4 }), row(3, "C Jets", { previous_rank: 1 })]);
  assert.equal(biggestMove(t, 1), "Up 2: Lions & Bears");
  assert.equal(biggestMove(t, -1), "Down 2: Jets");
  assert.equal(biggestMove(powerTeams([row(1, "A Lions")]), 1), null);
  assert.equal(powerPeriod("Season 88 — Week 14"), "Season 88, after Week 14");
  assert.equal(powerPeriod("Preseason"), "Preseason");
  assert.equal(describePower({ week: "Preseason", rows: [row(1, "Detroit Lions")] }), "Power rankings, Preseason. 1. Lions 8-5");
});

test("/power only uses names that index.js has", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("./index.js", import.meta.url), "utf8");
  const branch = src.match(/case "power": \{([\s\S]*?)\n {6}\}/)[1];
  const embeds = await import("./embeds.js");
  const sent = [];
  const run = (data, draw) => new Function("getPowerRankings", "powerRankingsEmbed", "cardReply", "renderPowerCard", "describePower", "routeUrl", "ROUTES", "interaction",
    `return (async () => { do { ${branch.replace(/break;\s*$/, "")} } while (false); })()`)(
    async () => data, embeds.powerRankingsEmbed,
    async (drawIt, filename, alt, links, text) => { try { return { png: await drawIt(), filename, alt, links }; } catch { return text(); } },
    draw, describePower, embeds.routeUrl, embeds.ROUTES, { editReply: async (m) => sent.push(m) });
  for (const name of ["routeUrl", "ROUTES", "powerRankingsEmbed", "getPowerRankings", "renderPowerCard", "describePower"]) assert.match(src, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from`), name);
  await run({ week: "Season 88 — Week 14", rows: league }, renderPowerCard);
  assert.deepEqual(size(sent[0].png), [2160, 2700]);
  assert.match(sent[0].links[0][1], /\/power-rankings$/);
  // A failed picture, or no rankings yet, answers with the text version.
  await run({ week: "Season 88 — Week 14", rows: league }, async () => { throw new Error("no"); });
  await run({ week: null, rows: [] }, renderPowerCard);
  assert.ok(sent[1].embeds.length && sent[2].embeds.length);
});
