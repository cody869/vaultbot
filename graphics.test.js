import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID ??= "test";

const { buildBracket, describeBracket } = await import("./playoffBracket.js");
const { renderBracketCard } = await import("./bracketCard.js");
const { renderTradeBlockPoster, blockPlayers, posterButtons } = await import("./tradeBlockCard.js");
const { dueListings, blockMessage } = await import("./tradeBlockWatcher.js");
const { withoutRatings, gateOf } = await import("./draftProspects.js");
const { renderProspectCard, prospectSvg, prospectSides, photoUrl } = await import("./prospectCard.js");
const { prospectFlipRows } = await import("./embeds.js");
const { attrDisplay } = await import("./prospectGateDisplay.js");
const { TEAMS } = await import("./teamLogos.js");
const { colorLook } = await import("./wideCard.js");
const { lit, whiteOn, playerFoil, SILVER, GOLD } = await import("./stage.js");
const isImage = (b) => b[0] === 0xff && b[1] === 0xd8;

// --- bracket ---
const seeds = { MIA: 1, HOU: 2, LV: 3, BAL: 4, NYJ: 5, IND: 6, KC: 7, TB: 1, CHI: 2, DAL: 3, SEA: 4, DET: 5, ATL: 6, NO: 7 };
const g = (week, homeTeam, awayTeam, user1_score, user2_score) => ({ week, homeTeam, awayTeam, user1_score, user2_score, season_number: 86, status: user1_score == null ? 1 : user1_score > user2_score ? 3 : 2 });
const reg = [g(1, "Miami Dolphins", "Houston Texans", 20, 10)];
const wild = [
  g(19, "Houston Texans", "Kansas City Chiefs", 24, 17), g(19, "Las Vegas Raiders", "Indianapolis Colts", 23, 13), g(19, "Baltimore Ravens", "New York Jets", 35, 34),
  g(19, "Chicago Bears", "New Orleans Saints", 39, 41), g(19, "Dallas Cowboys", "Atlanta Falcons", 20, 10), g(19, "Seattle Seahawks", "Detroit Lions", 36, 47),
];
const abbrs = (x) => [x.away?.abbr ?? null, x.home?.abbr ?? null];

test("before the playoffs the bracket is a projection with a bye and three games a side", async () => {
  const b = buildBracket({ season: 86, games: reg, seeds });
  assert.equal(b.projected, true);
  const [afc, nfc] = b.conferences;
  assert.equal(afc.bye.abbr, "MIA");
  assert.deepEqual(afc.wild.map(abbrs), [["NYJ", "BAL"], ["IND", "LV"], ["KC", "HOU"]]);
  assert.deepEqual(nfc.div.map(abbrs), [[null, "TB"], [null, null]]);
  assert.equal(b.champion, null);
  assert.ok(isImage(await renderBracketCard(b)));
});

test("two teams sharing a seed partway through a week falls back to records", () => {
  const games = [g(1, "Buffalo Bills", "Miami Dolphins", 30, 3), g(1, "Jacksonville Jaguars", "Houston Texans", 30, 20)];
  const b = buildBracket({ season: 88, games, seeds: { ...seeds, MIA: undefined, BUF: 1, JAX: 1 } });
  const afc = b.conferences[0], all = [afc.bye, ...afc.wild.flatMap((x) => [x.home, x.away])].map((s) => s.abbr);
  assert.equal(new Set(all).size, 7);
  assert.ok(all.includes("BUF") && all.includes("JAX"));
});

test("wild card winners are reseeded: the 1 seed hosts the lowest seed left", () => {
  const b = buildBracket({ season: 86, games: [...reg, ...wild], seeds });
  const [afc, nfc] = b.conferences;
  assert.deepEqual(afc.div.map(abbrs), [["BAL", "MIA"], ["LV", "HOU"]]);
  assert.deepEqual(nfc.div.map(abbrs), [["NO", "TB"], ["DET", "DAL"]]);
  assert.deepEqual(abbrs(nfc.wild[0]), ["NO", "CHI"]); // drawn beside the game its winner goes to
  // One game still to play: nobody is placed early.
  const part = buildBracket({ season: 86, games: [...reg, ...wild.slice(1), g(19, "Houston Texans", "Kansas City Chiefs")], seeds });
  assert.deepEqual(part.conferences[0].div.map(abbrs), [[null, "MIA"], [null, null]]);
});

test("a finished bracket follows the real games to a champion, whoever is listed at home", async () => {
  const rest = [
    g(20, "Miami Dolphins", "Baltimore Ravens", 37, 19), g(20, "Houston Texans", "Las Vegas Raiders", 28, 32),
    g(20, "Dallas Cowboys", "Detroit Lions", 38, 0), g(20, "Tampa Bay Buccaneers", "New Orleans Saints", 45, 15),
    g(21, "Miami Dolphins", "Las Vegas Raiders", 48, 27), g(21, "Tampa Bay Buccaneers", "Dallas Cowboys", 23, 29),
  ];
  for (const sb of [g(23, "Dallas Cowboys", "Miami Dolphins", 29, 35), g(23, "Miami Dolphins", "Dallas Cowboys", 35, 29)]) {
    const b = buildBracket({ season: 86, games: [...reg, ...wild, ...rest, sb], seeds });
    assert.equal(b.champion.abbr, "MIA");
    assert.deepEqual([b.final.away.abbr, b.final.as, b.final.home.abbr, b.final.hs], ["MIA", 35, "DAL", 29]);
    assert.match(describeBracket(b), /Dolphins won the Super Bowl 35-29/);
    assert.ok(isImage(await renderBracketCard(b)));
  }
});

// --- trade block ---
const NOW = Date.parse("2027-01-02T12:00:00Z");
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const entry = (player_fullName, player_ovr, min, x = {}) => ({ entry_type: "player", player_fullName, player_position: "WR", player_ovr, team_name: "Dallas Cowboys", created_date: ago(min), ...x });

test("only new stars are posted, once, after the owner is done adding", () => {
  const block = [entry("Star One", 95, 30), entry("Role Player", 80, 30), entry("Old Star", 97, 600), entry("Young X", 84, 20, { player_devTrait: "X-Factor" }), entry("Star One", 95, 30)];
  const [due, ...more] = dueListings(block, [], NOW);
  assert.equal(more.length, 0);
  assert.deepEqual(due.stars.map((e) => e.player_fullName), ["Star One", "Young X"]);
  const text = blockMessage(due);
  assert.match(text, /Star One.*Young X.* are on the block — Dallas Cowboys/);
  assert.equal(dueListings(block, [text], NOW).length, 0);
  assert.equal(dueListings([...block, entry("Just Added", 70, 1)], [], NOW).length, 0);
  // Same name on another team is a different player.
  assert.equal(dueListings([entry("Star One", 95, 30, { team_name: "Chicago Bears" })], [text], NOW).length, 1);
});

test("trade block graphics draw with players and with picks only", async () => {
  const pick = { entry_type: "pick", pick_label: "Future R1", pick_notes: "", team_name: "Dallas Cowboys" };
  const many = Array.from({ length: 20 }, (_, i) => entry(`Player ${i}`, 99 - i, 10));
  assert.equal(blockPlayers([...many, many[0], pick]).length, 20);
  assert.ok(isImage(await renderTradeBlockPoster({ team: "Dallas Cowboys", entries: [...many, pick], star: many[3] })));
  assert.ok(isImage(await renderTradeBlockPoster({ team: "Dallas Cowboys", entries: [pick] })));
});

test("every pictured player has a button to their own page, in the picture's order", () => {
  const read = (rows) => rows.map((r) => r.toJSON().components.map((c) => [c.label, c.url]));
  const many = Array.from({ length: 20 }, (_, i) => entry(`Player ${i}`, 99 - i, 10));
  const few = read(posterButtons(many.slice(0, 9), many[3]));
  assert.deepEqual(few.map((r) => r.length), [1, 2, 2, 2, 2]);
  assert.match(few[0][0][1], /\/players\/Player%203\?pos=WR$/);
  assert.deepEqual(few.slice(1).flat().map(([l]) => l), [0, 1, 2, 4, 5, 6, 7, 8].map((i) => `Player ${i} · ${99 - i}`));
  // Discord refuses a message with more than five rows, or five buttons in one.
  const full = read(posterButtons(many));
  assert.ok(full.length <= 5 && full.every((r) => r.length >= 1 && r.length <= 5));
  assert.equal(read(posterButtons(many)).flat().length, 13);
  const odd = read(posterButtons([entry("x".repeat(200), null, 10, { player_position: null })]))[0][0];
  assert.ok(odd[0].length <= 80 && !odd[1].includes("?pos"));
  assert.deepEqual(posterButtons([{ entry_type: "pick", pick_label: "Future R1", team_name: "Dallas Cowboys" }]), []);
});

test("white words stay readable on every team's wall", async () => {
  for (const t of Object.values(TEAMS)) assert.ok(whiteOn(lit({ ...colorLook(t.color) }).wall) >= 3, t.name);
});

test("foil follows the dev trait, and prospects never get one", async () => {
  assert.equal(playerFoil("Superstar"), GOLD);
  assert.equal(playerFoil("Star"), SILVER);
  const four = ["X-Factor", "2", 1, "Normal"].map(playerFoil);
  assert.equal(new Set(four).size, 4);
  assert.equal(playerFoil(null), four[3]);
  const p = { player_fullName: "Sam Test", player_position: "WR", draft_class_season: 90 };
  const plain = await renderProspectCard(p, 0);
  assert.ok(plain.equals(await renderProspectCard({ ...p, player_devTrait: "X-Factor", dev_trait_potential: "X-Factor" }, 0)));
});

// --- prospects ---
const raw = (id, season, x = {}) => ({ id, draft_class_season: season, is_active: true, player_fullName: `P ${id}`, player_position: "WR", spd: 91, projected_ovr: 82, dev_trait_potential: "X-Factor", archetype: "Deep Threat", overall_grade: "A", overall_rank: 4, strengths: ["Fast"], scouting_blurb: "x", ...x });
const gates = [{ draft_class_season: 88, gate_level: 4, is_archived: true }, { draft_class_season: 89, gate_level: 2 }, { draft_class_season: 90, gate_level: 0 }, { draft_class_season: 91, gate_level: 3 }];

test("without the Vault's masking no rating leaves the loader, and each gate opens only its own fields", () => {
  const rows = withoutRatings([raw("a", 88), raw("b", 89), raw("c", 90), raw("d", 91), raw("e", 89, { is_drafted: true }), raw("f", 89, { is_active: false }), raw("g", 95)], gates);
  assert.deepEqual(rows.map((r) => [r.id, gateOf(r)]), [["b", 2], ["c", 0], ["d", 3]]);
  for (const r of rows) for (const k of ["spd", "projected_ovr", "dev_trait_potential", "scouting_blurb"]) assert.ok(!(k in r), k);
  const [b, c, d] = rows;
  assert.deepEqual([b.archetype, b.overall_grade, c.archetype, d.overall_grade], ["Deep Threat", undefined, undefined, "A"]);
  assert.equal(gateOf({}), 0);
  assert.equal(gateOf({ scouting_gate: 9 }), 0);
});

// Every piece of text on the card, all its sides together.
async function printed(p, gate) {
  const sides = await Promise.all(prospectSides(p, gate).map((side) => prospectSvg(p, gate, side)));
  return sides.flatMap((svg) => [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1]));
}

test("the prospect card prints only what each gate allows, even if the row holds more", async () => {
  const p = { ...raw("a", 89), player_fullName: "Sam Test", height: "6'1\"", weight: 207, age: 21, round_projection: "Round 1", bust_risk: "Low", weaknesses: ["Drops"], college_stats_by_season: [{ season_number: 88, stat_line: "70 rec" }] };
  const has = async (gate) => { const w = await printed(p, gate); return (t) => w.includes(t); };
  for (const gate of [0, 1, 2, 3, 4]) {
    const w = await has(gate);
    assert.equal(w("207 lb"), gate >= 1, `weight at ${gate}`);
    assert.equal(w(attrDisplay(91, gate, "spd").replace("-", "–")), gate >= 1, `speed range at ${gate}`);
    for (const t of ["Deep Threat", "70 rec"]) assert.equal(w(t), gate >= 2, `${t} at ${gate}`);
    for (const t of ["A", "#4", "Round 1", "Low", "Fast", "Drops"]) assert.equal(w(t), gate >= 3, `${t} at ${gate}`);
    for (const t of ["91", "82", "X-Factor"]) assert.equal(w(t), false, `${t} at ${gate}`);
    for (const side of prospectSides(p, gate)) assert.ok(isImage(await renderProspectCard(p, gate, side)));
  }
  assert.ok((await printed({ ...p, ratings_unavailable: true }, 2)).includes("Rating ranges are on the Vault."));
});

test("a prospect card only turns to sides its gate has opened", async () => {
  const p = { ...raw("a", 89), weaknesses: ["Drops"] };
  assert.deepEqual([0, 1, 2, 3].map((gate) => prospectSides(p, gate)), [["front"], ["front", "back"], ["front", "back"], ["front", "back", "report"]]);
  // An old button can't open a side early.
  assert.equal(await prospectSvg(p, 0, "back"), await prospectSvg(p, 0, "front"));
  assert.ok(!(await prospectSvg(p, 2, "report")).includes("Drops"));
  const ids = prospectFlipRows("p1", prospectSides(p, 3), "back").flatMap((r) => r.toJSON().components.map((c) => [c.custom_id, c.label]));
  assert.deepEqual(ids, [["prospect_flip:p1:front", "Flip to front"], ["prospect_flip:p1:report", "Scouting report"]]);
  assert.deepEqual(prospectFlipRows("p1", ["front"], "front"), []);
});

test("prospect photos saved on the Vault resolve to its address", () => {
  assert.match(photoUrl("/players/vault/x.webp"), /^https:\/\/.+\/players\/vault\/x\.webp$/);
  assert.equal(photoUrl("https://a.test/b.png"), "https://a.test/b.png");
  assert.equal(photoUrl(null), null);
});
