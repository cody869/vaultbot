// Run: node --test cards.test.js
// The trade, compare and team graphics, drawn without a network: logos and
// portraits that can't load must fall back, never fail the card.
import test from "node:test";
import assert from "node:assert/strict";

process.env.BASE44_APP_ID = "app";
globalThis.fetch = async () => { throw new Error("offline"); };

const { renderTradeCard, splitPick } = await import("./tradeCard.js");
const { renderCompareCard } = await import("./compareCard.js");
const { renderTeamCard } = await import("./teamCard.js");
const { tradeSides, approvalPost } = await import("./tradeVoting.js");
const { renderPlayerCard, splitName } = await import("./playerCard.js");
const { fitWide, devTrait } = await import("./wideCard.js");
const { recentResults } = await import("./vault.js");
const { playerFlipRow } = await import("./embeds.js");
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

test("every player view draws, with and without data", async () => {
  const p = { player_fullName: "Sam Test Jr.", player_position: "TE", team_abbrName: "AZ", spd: 90, passBlock: 60, abilities: [{ title: "A", rank: "Gold" }] };
  const data = { weekly: { season: 88, weeks: [{ week_index: 1 }] }, season: [{ season: 88 }] };
  for (const view of ["overview", "back", "ratings", "weekly", "season"]) {
    assert.ok(isImage(await renderPlayerCard(p, null, view, data)), view);
    assert.ok(isImage(await renderPlayerCard({}, null, view)), `${view}, empty`);
  }
});

test("the front takes recap art, and ignores a file that isn't a picture", async () => {
  const wide = await sharp({ create: { width: 1536, height: 1024, channels: 3, background: "#00ff00" } }).jpeg().toBuffer();
  const pixel = async (art) => [...(await sharp(await renderPlayerCard({ player_fullName: "Sam Test" }, null, "overview", { art })).extract({ left: 750, top: 900, width: 1, height: 1 }).raw().toBuffer())];
  assert.ok((await pixel(wide))[1] > 200);
  assert.ok((await pixel(Buffer.from("no")))[1] < 200);
});

test("Flip turns the card over and only offers the other side", () => {
  const button = (view) => playerFlipRow("p1", view).toJSON().components[0];
  assert.deepEqual([button("overview").custom_id, button("overview").label], ["player_flip:p1:back", "Flip to ratings"]);
  assert.deepEqual([button("back").custom_id, button("back").label], ["player_flip:p1:overview", "Flip to front"]);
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

test("pick labels and initials", () => {
  assert.deepEqual(splitPick("Current R1 (via Indianapolis Colts)"), { main: "Current R1", via: "via Indianapolis Colts" });
  assert.deepEqual(splitPick("Future R2.25"), { main: "Future R2.25", via: null });
  assert.deepEqual(["Byron Murphy II", "Mike Harrell", "Cher"].map(initialsOf), ["BM", "MH", "CH"]);
});
