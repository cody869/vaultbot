// Run: node --test cards.test.js
// The trade, compare and team graphics, drawn without a network: logos and
// portraits that can't load must fall back, never fail the card.
import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID = "app";
globalThis.fetch = async () => { throw new Error("offline"); };

const { renderTradeCard, splitPick, pickFacts, arrange } = await import("./tradeCard.js");
const { facts, miniCard, cropArt } = await import("./collectorCard.js");
const { renderCompareCard } = await import("./compareCard.js");
const { renderTeamCard } = await import("./teamCard.js");
const { tradeSides, approvalPost } = await import("./tradeVoting.js");
const { renderPlayerCard, splitName } = await import("./playerCard.js");
const { fitWide, devTrait } = await import("./wideCard.js");
const { recentResults } = await import("./vault.js");
const { playerEmbed } = await import("./embeds.js");
const sharp = (await import("sharp")).default;
const { initialsOf } = await import("./heroCard.js");

const isImage = (b) => b[0] === 0xff && b[1] === 0xd8;
const trade = {
  team1: "Washington Commanders", team2: "Denver Broncos", votes: [{ vote: "approve" }],
  team1_players: ["Derick Hall"], team1_picks: ["Future R1"], team2_players: ["Xavier Beasley"], team2_picks: [],
};
const players = new Map([["derick hall", { player_ovr: 80 }], ["xavier beasley", { player_ovr: 88 }]]);

test("each team is shown receiving what the other sent", () => {
  const [was, den] = tradeSides(trade, players);
  assert.deepEqual([was.team, was.players[0].name, was.players[0].player.player_ovr, was.picks], ["Washington Commanders", "Xavier Beasley", 88, []]);
  assert.deepEqual([den.team, den.players[0].name, den.picks], ["Denver Broncos", "Derick Hall", ["Future R1"]]);
});

test("the approval posts a picture, tags the owners and describes the trade", async () => {
  const post = await approvalPost(trade, players, { owners: [{ discordId: "1" }, { discordId: "2" }] });
  assert.match(post.content, /^<@1> <@2>\n/);
  assert.ok(isImage(post.files[0].attachment));
  assert.match(post.files[0].description, /Denver Broncos receives Derick Hall, Future R1/);
});

test("a failed picture still posts the trade as text", async () => {
  const post = await approvalPost(trade, players, { owners: [{ discordId: "1" }] }, async () => { throw new Error("no"); });
  assert.equal(post.files, undefined);
  assert.match(post.content, /Trade Approved/);
  assert.match(post.content, /<@1>/);
});

test("cards draw with missing data", async () => {
  assert.ok(isImage(await renderTradeCard({}, tradeSides({}))));
  assert.ok(isImage(await renderCompareCard({ player_fullName: "A" }, { player_position: "K", spd: 60 })));
  assert.ok(isImage(await renderTeamCard({ teamName: "Nowhere", roster: [] })));
});

test("the player card shows both sides, bordered, with see-through corners", async () => {
  const p = { player_fullName: "Sam Test Jr.", player_position: "TE", team_abbrName: "AZ", spd: 90, passBlock: 60, player_devTrait: "Superstar", abilities: [{ title: "A", rank: "Gold" }] };
  const card = await renderPlayerCard(p), { data, info } = await sharp(card).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([(await sharp(card).metadata()).format, info.width, info.height], ["webp", 3040, 2100]);
  const at = (x, y) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  for (const left of [0, 1540]) for (const [x, y] of [[4, 1050], [1495, 1050], [750, 4], [750, 2095]]) {
    const [r, g, , a] = at(left + x, y);
    assert.ok(r > 120 && g > 80 && a === 255, `${left} ${x},${y}`);
  }
  for (const x of [1, 1520, 3038]) assert.equal(at(x, 1)[3], 0);
  assert.ok((await renderPlayerCard({})).length);
});

test("a wide picture is cut a little right of its middle, and finished art is kept whole", async () => {
  const strip = (width, left, w) => sharp({ create: { width, height: 1700, channels: 3, background: "#ff0000" } }).composite([{ input: { create: { width: w, height: 1700, channels: 3, background: "#00ff00" } }, left, top: 0 }]).jpeg().toBuffer();
  const edges = async (bytes) => {
    const { data, info } = await sharp(Buffer.from((await cropArt(bytes)).split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
    return [20, info.width - 20].map((x) => data[(800 * info.width + x) * 3 + 1] > 200);
  };
  // 2396 wide leaves 1000 to spare, so the card starts 780 in.
  assert.deepEqual(await edges(await strip(2396, 780, 1396)), [true, true]);
  assert.deepEqual(await edges(await strip(2396, 830, 1396)), [false, true]);
  assert.deepEqual(await edges(await strip(2396, 730, 1396)), [true, false]);
  assert.deepEqual(await edges(await strip(1396, 0, 1396)), [true, true]);
  // A commissioner's framing wins: hard left, then zoomed in on the middle half.
  const framed = async (bytes, spot) => edges(Object.assign(await bytes, { spot }));
  assert.deepEqual(await framed(strip(2396, 0, 1396), { x: 0, y: 0.5, zoom: 1 }), [true, true]);
  assert.deepEqual(await framed(strip(2396, 850, 696), { x: 0.5, y: 0, zoom: 2 }), [true, true]);
});

test("the text card has the key facts and no dropdown", () => {
  const out = playerEmbed({ id: "p1", player_fullName: "Sam Test", player_position: "QB", throwPower: 91, abilities: [{ title: "Gunslinger" }] });
  assert.match(out.content, /Contract[\s\S]*Throw Power:\*\* 91[\s\S]*Gunslinger/);
  assert.deepEqual(out.components, []);
});

test("the front takes recap art, and ignores a file that isn't a picture", async () => {
  const wide = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: "#00ff00" } }).jpeg().toBuffer();
  const pixel = async (art) => [...(await sharp(await renderPlayerCard({ player_fullName: "Sam Test" }, null, art)).extract({ left: 750, top: 900, width: 1, height: 1 }).raw().toBuffer())];
  assert.ok((await pixel(wide))[1] > 200);
  assert.ok((await pixel(Buffer.from("no")))[1] < 200);
});

test("names split and shrink to fit", () => {
  assert.deepEqual(splitName("Byron Murphy II"), ["Byron", "Murphy II"]);
  assert.deepEqual(splitName("Cher"), ["", "Cher"]);
  assert.equal(fitWide("LEE", 400, 62), 62);
  assert.ok(fitWide("FEATHERSTONEHAUGH-SMITH III", 400, 62) < 24);
  assert.deepEqual(["3", "Superstar", 1, "Star", "Normal", null].map((d) => devTrait(d)?.label), ["X-Factor", "Superstar", "Star", "Star", undefined, undefined]);
});

test("recent results read from the team's own side, this season only", () => {
  const g = (season_number, week, status, homeTeam, awayTeam, user1_score, user2_score) =>
    ({ season_number, week, status, homeTeam, awayTeam, user1_score, user2_score });
  const games = [
    g(87, 18, 3, "Denver Broncos", "Dallas Cowboys", 9, 0),
    g(88, 1, 3, "Denver Broncos", "Dallas Cowboys", 20, 10),
    g(88, 2, 2, "New York Jets", "Denver Broncos", 30, 7),
    g(88, 3, 4, "Denver Broncos", "Miami Dolphins", 7, 7),
    g(88, 4, 1, "Denver Broncos", "Buffalo Bills", 0, 0),
    g(88, 3, 3, "New York Giants", "Buffalo Bills", 3, 0),
  ];
  assert.deepEqual(recentResults(games, "Denver Broncos").map((r) => [r.week, r.result, r.home, r.opponent, r.us, r.them]),
    [[3, "T", true, "Dolphins", 7, 7], [2, "L", false, "Jets", 7, 30], [1, "W", true, "Cowboys", 20, 10]]);
  assert.deepEqual(recentResults([], "Denver Broncos"), []);
});

test("with no player coming, the best pick is the card and the rest are listed", () => {
  const picks = ["Current R4", "Future R1 (via Denver Broncos)", "Current R1.09", "Future R2"];
  const got = arrange({ players: [], picks });
  assert.deepEqual([got.pick, got.picks], ["Current R1.09", ["Current R4", "Future R1 (via Denver Broncos)", "Future R2"]]);
  const two = arrange({ players: [{ name: "B", player: { player_ovr: 70 } }, { name: "A", player: { player_ovr: 90 } }], picks });
  assert.deepEqual([two.lead.name, two.rest.length, two.picks.length], ["A", 1, 4]);
  assert.deepEqual(pickFacts("Current R1.09"), { round: "R1", first: "Current", last: "Round 1", badge: "Pick 9" });
  assert.equal(pickFacts("Future R1 (via Denver Broncos)").badge, "Via Broncos");
  assert.equal(pickFacts("Cash").last, "Cash");
});

test("a traded player's card is in his new team's colours", async () => {
  const p = { player_fullName: "Sam Test", team_abbrName: "KC", team_name: "Kansas City Chiefs", madden_roster_id: 1 };
  assert.equal(facts(p, { team_name: "Denver Broncos" }).abbr, "DEN");
  assert.equal(facts(p, null).abbr, "KC");
  const offline = globalThis.fetch, asked = [];
  globalThis.fetch = async (u) => { asked.push(String(u)); throw new Error("offline"); };
  await miniCard(p, 0, 0, 100, "a", { art: false });
  assert.ok(!asked.some((u) => u.includes("recap-art")));
  await miniCard(p, 0, 0, 100, "b");
  assert.ok(asked.some((u) => u.includes("recap-art/1")));
  globalThis.fetch = offline;
});

test("pick labels and initials", () => {
  assert.deepEqual(splitPick("Current R1 (via Indianapolis Colts)"), { main: "Current R1", via: "via Indianapolis Colts" });
  assert.deepEqual(splitPick("Future R2.25"), { main: "Future R2.25", via: null });
  assert.deepEqual(["Byron Murphy II", "Mike Harrell", "Cher"].map(initialsOf), ["BM", "MH", "CH"]);
});
