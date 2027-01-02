// Run: node --test streamWatcher.test.js
// A go-live post and MEE6's later edits, against a small stand-in for the Vault's API.
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";

process.env.BASE44_APP_ID = "app";
process.env.BASE44_SERVER_URL = "https://vault.test";
process.env.BASE44_TOKEN = "t".repeat(40);
process.env.STREAMS_CHANNEL_ID = "1";

const streams = [{ id: "old", game_id: "other", twitch_login: "annplays", discord_message_id: "m0" }];
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const { pathname, searchParams } = new URL(url);
  const method = init.method || "GET", [, entity, id] = pathname.split("/api/apps/app/")[1].split("/");
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ method, entity, query: Object.fromEntries(searchParams), body });
  if (pathname.endsWith("/changes")) return Response.json({ tables: {} });
  if (entity === "GameStream") {
    if (method === "POST") { streams.push({ id: `n${streams.length}`, ...body }); return Response.json({}); }
    if (method !== "GET") { Object.assign(streams.find((s) => s.id === id), body); return Response.json({}); }
    const game = searchParams.get("game_id");
    return Response.json(streams.filter((s) => !game || s.game_id === game));
  }
  return Response.json({
    AppConfig: [{ key: "current_season_number", value: "88" }],
    Game: [{ id: "g1", season_number: 88, week: 15, homeTeam: "Detroit Lions", awayTeam: "Chicago Bears", status: 1 }],
    LeagueMember: [{ id: "a", team_name: "Detroit Lions", username: "annplays", twitch_username: "annplays", status: "active" }],
  }[entity] || []);
};
const { Events } = await import("discord.js");
const { startStreamWatcher } = await import("./streamWatcher.js");
const client = new EventEmitter();
startStreamWatcher(client);
const post = (event, title) => {
  const message = { id: "m1", channelId: "1", createdTimestamp: Date.now(), content: "", embeds: [{ url: "https://twitch.tv/annplays", title }] };
  client.emit(event, ...(event === Events.MessageUpdate ? [null, message] : [message]));
};
const until = async (done) => { for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 25)); assert.ok(done()); };
const reads = () => calls.filter((c) => c.entity === "GameStream" && c.method === "GET");

test("a stream is saved once, edits update it, and only its game's streams are downloaded", async () => {
  post(Events.MessageCreate, "XCFL Lions vs Bears");
  await until(() => streams.length === 2);
  assert.equal(streams[1].game_id, "g1");
  const before = reads().length;
  post(Events.MessageUpdate, "XCFL Lions vs Bears");
  await until(() => reads().length > before);
  post(Events.MessageUpdate, "XCFL Lions vs Bears, second half");
  await until(() => /second half/.test(streams[1].stream_title));
  assert.equal(streams.length, 2);
  assert.ok(reads().length && reads().every((c) => c.query.game_id === "g1"));
});
