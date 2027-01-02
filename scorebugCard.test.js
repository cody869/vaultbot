// Run: node --test scorebugCard.test.js
// The final score graphics, drawn without a network.
import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID = "app";
globalThis.fetch = async () => { throw new Error("offline"); };
const { renderScorebugCard } = await import("./scorebugCard.js");
const { playoffRound, playoffPerformers } = await import("./scorebugHelper.js");
const sharp = (await import("sharp")).default;

const row = (player_full_name, team_abbrName, stats) => ({ player_full_name, team_abbrName, roster_id: player_full_name.length, ...stats });
const A = { abbr: "DAL", score: 31, record: "11-6" }, B = { abbr: "CIN", score: 27 };
const size = async (png) => { const { width, height, format } = await sharp(png).metadata(); return [format, width, height]; };

test("playoff weeks go by the round's name, other weeks have none", () => {
  assert.deepEqual([19, 20, 21, 23].map((w) => playoffRound(w, "DAL")), ["Wild Card Round", "Divisional Round", "NFC Championship", "Super Bowl"]);
  assert.equal(playoffRound(21, "CIN"), "AFC Championship");
  for (const w of [1, 18, null, undefined]) assert.equal(playoffRound(w, "DAL"), null);
});

test("the star always comes from the winning team, defenders included", () => {
  const rows = [
    row("Losing Star", "CIN", { rec_catches: 9, rec_yds: 220, rec_tds: 4 }),
    row("Pass Rusher", "DAL", { def_total_tackles: 6, def_sacks: 3 }),
    row("Quiet Back", "DAL", { rush_att: 1, rush_yds: 9 }),
    row("No Stats", "DAL", {}),
  ];
  const { star, second, other } = playoffPerformers(rows, "DAL", "CIN");
  assert.deepEqual([star.name, star.line], ["Pass Rusher", "6 tackles, 3 sacks"]);
  assert.deepEqual([second.name, second.line], ["Quiet Back", "1 rush, 9 yds, 0 TD"]);
  assert.deepEqual([other.name, other.line], ["Losing Star", "9 catches, 220 yds, 4 TD"]);
  assert.deepEqual(playoffPerformers([], "DAL", "CIN"), { star: null, second: null, other: null });
});

test("a scoreboard draws with any number of performers, and for a tie", async () => {
  const people = [1, 2, 3].map((i) => ({ name: `Player ${i} <&>`, team: i === 3 ? "??" : "DAL", line: "1 TD" }));
  for (const contributors of [undefined, people.slice(0, 1), people]) assert.deepEqual(await size(await renderScorebugCard({ week: 5, teamA: A, teamB: B, contributors })), ["png", 1500, 480]);
  assert.ok(await renderScorebugCard({ week: null, teamA: { abbr: "DAL", score: 20 }, teamB: { abbr: "CIN", score: 20 } }));
});

test("a playoff card draws with recap art, without a photo, and without stats", async () => {
  const star = { name: "Jo Test", line: "3 TD", player: { player_fullName: "Jo Test", player_devTrait: "X-Factor" } };
  const art = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: "#208040" } }).jpeg().toBuffer();
  for (const performers of [{ star: { ...star, art } }, { star: { ...star, art: Buffer.from("broken") } }, { star }, { star: { name: "Jo Test", line: "3 TD" } }, undefined])
    assert.deepEqual(await size(await renderScorebugCard({ round: "Super Bowl", teamA: A, teamB: B, performers })), ["png", 1500, 800]);
});

test("a playoff final draws with all three performers", async () => {
  const star = (name) => ({ name, line: "16 rushes, 143 yds, 1 TD", player: { player_fullName: name } });
  const png = await renderScorebugCard({ round: "Divisional Round", teamA: { abbr: "MIA", score: 31, record: "12-5" }, teamB: { abbr: "DET", score: 20 }, performers: { star: star("A One"), second: star("B Two"), other: star("C Three") } });
  assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47]);
});
