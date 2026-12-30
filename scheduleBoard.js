// scheduleBoard.js — a live /scores board in #schedule.
//
// One message per week, in the same compact format as /scores: finals,
// Scheduled, Not Yet Scheduled (and, in weeks 17-18, No Playoff
// Implications). It is posted when the league moves to a new week, edited in
// place as games get scheduled and finals come in, and deleted when the next
// week's board goes up.
//
// "The current week" is the Vault's own rule (Week Central): the lowest week
// with an unplayed game, moved forward once a LeagueAdvance time for that week
// has passed. leagueWeek()/nextWeek() below are copied verbatim from the
// app's src/lib/eastern.js -- KEEP IN SYNC.
//
// No stored state: the board is recognised by the marker in its embed footer
// ("Live board · S<season> W<week>"), so a restart or a deploy overlap finds
// the existing message instead of posting a second one, and any stray boards
// (an older week, or a duplicate) are cleaned up on the next tick.
//
// Env:
//   SCHEDULE_CHANNEL_ID        channel to post in (default: XCFL's #schedule,
//                              same as scheduleWatcher.js)
//   SCHEDULE_BOARD_ENABLED     "false" to turn the board off
//   SCHEDULE_BOARD_POLL_SECONDS  how often to refresh (default 60)

import { list, pollCached, getScores } from "./vault.js";
import { scoresEmbed } from "./embeds.js";
import { isRateLimited } from "./base44Pacer.js";

const CHANNEL_ID = process.env.SCHEDULE_CHANNEL_ID || "468580053865725994";
const ENABLED = process.env.SCHEDULE_BOARD_ENABLED !== "false";
const POLL_MS = Number(process.env.SCHEDULE_BOARD_POLL_SECONDS || 60) * 1000;
const MARKER = "Live board";
const SCAN_LIMIT = 100; // recent messages searched for an existing board

// --- league week (copied from the app's src/lib/eastern.js) -------------------

function nextWeek(w) {
  const n = Number(w);
  return n === 21 ? 23 : n + 1;
}

/**
 * The week the league is on: the lowest week with an unplayed game -- but never
 * behind a week whose advance has already happened. When the league advances
 * early, or before the last results of a week are exported, that week can keep
 * an "unplayed" game forever; a passed advance moves things on anyway.
 *
 * games:    Game rows ({ week, ... }); isPlayed(game) decides played
 * advances: LeagueAdvance rows. Newest row per week wins; superseded rows ignored.
 */
function leagueWeek(games = [], advances = [], isPlayed = () => false, now = Date.now()) {
  const weeks = [...new Set(games.map((g) => g.week).filter((w) => w != null).map(Number))].sort((a, b) => a - b);
  const open = games.filter((g) => g.week != null && !isPlayed(g)).map((g) => Number(g.week));
  let week = open.length ? Math.min(...open) : (weeks.length ? weeks[weeks.length - 1] : null);
  const newest = new Map();
  [...advances]
    .filter((a) => !a.superseded_at && a.advance_at)
    .sort((a, b) => String(b.created_date || '').localeCompare(String(a.created_date || '')))
    .forEach((a) => { if (!newest.has(Number(a.week))) newest.set(Number(a.week), a); });
  const passed = [...newest.values()].filter((a) => Date.parse(a.advance_at) <= now).map((a) => Number(a.week));
  if (passed.length) {
    const after = nextWeek(Math.max(...passed));
    if (weeks.includes(after) && (week == null || after > week)) week = after;
  }
  return week;
}

// Week Central's own isPlayed (src/pages/WeekCentral.jsx).
const isPlayed = (g) => Number(g.status) === 2 || Number(g.status) === 3 || (g.user1_score || 0) + (g.user2_score || 0) > 0;

// --- state -----------------------------------------------------------------

let client = null;
let boardMsg = null;      // the live board message we're maintaining
let lastContentKey = "";  // title+description last written, to skip no-op edits
let running = false;
let rerun = false;

const markerFor = (season, week) => `${MARKER} · S${season} W${week}`;
const isBoard = (m) =>
  m?.author?.id === client.user.id && String(m.embeds?.[0]?.footer?.text || "").includes(MARKER);

// --- data --------------------------------------------------------------------

async function loadState({ fresh = false } = {}) {
  // Game is shared with the Vegas watcher's 55s cache, so the board adds no
  // extra Game reads. ScheduledGame skips the cache when nudged by a new
  // #schedule post so the board reflects it right away.
  const [games, advances, scheduled] = await Promise.all([
    pollCached("vegas:games", 55_000, () => list("Game", {}, { reuse: true })),
    pollCached("board:advances", 120_000, () => list("LeagueAdvance", {}, { limit: 500, sort: "-created_date", reuse: true })),
    fresh
      ? list("ScheduledGame", {}, { limit: 5000 })
      : pollCached("board:scheduled", 55_000, () => list("ScheduledGame", {}, { limit: 5000, reuse: true })),
  ]);
  if (!games.length) return null;
  const season = Math.max(...games.map((g) => g.season_number ?? 0));
  const inSeason = games.filter((g) => g.season_number === season);
  const week = leagueWeek(inSeason, advances.filter((a) => Number(a.season_number) === season), isPlayed);
  if (week == null) return null;
  return { season, week, games, scheduled };
}

function renderBoard(data, scores) {
  const embed = scoresEmbed(scores);
  const json = embed.toJSON();
  const contentKey = `${json.title}\n${json.description || ""}`;
  embed.setFooter({ text: `XCFL Vault · ${markerFor(data.season, data.week)} · updates automatically` });
  return { embed, contentKey };
}

// --- discord -----------------------------------------------------------------

async function findBoards(channel) {
  const found = [];
  if (boardMsg) {
    const m = await channel.messages.fetch(boardMsg.id).catch(() => null);
    if (m) found.push(m);
  }
  const recent = await channel.messages.fetch({ limit: SCAN_LIMIT }).catch(() => null);
  for (const m of recent?.values() ?? []) {
    if (isBoard(m) && !found.some((f) => f.id === m.id)) found.push(m);
  }
  return found;
}

async function tick({ fresh = false } = {}) {
  if (!client?.isReady() || isRateLimited()) return;
  const data = await loadState({ fresh });
  if (!data) return;
  const scores = await getScores(data.week, data.season, { games: data.games, scheduled: data.scheduled });
  const { embed, contentKey } = renderBoard(data, scores);

  const channel = await client.channels.fetch(CHANNEL_ID);
  const marker = markerFor(data.season, data.week);
  const boards = await findBoards(channel);

  // Keep exactly one board for the current week (the oldest, so the original
  // post survives a duplicate); delete everything else -- the previous week's
  // board on an advance, or a duplicate from a deploy overlap.
  const current = boards
    .filter((m) => m.embeds[0].footer.text.includes(marker))
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);
  const keep = current[0] ?? null;
  for (const m of boards) {
    if (m.id === keep?.id) continue;
    await m.delete().then(
      () => console.log(`[BOARD] deleted old board ${m.id} (${m.embeds[0].footer.text})`),
      (err) => console.warn(`[BOARD] could not delete ${m.id}: ${err.message}`)
    );
  }

  if (!keep) {
    boardMsg = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    lastContentKey = contentKey;
    console.log(`[BOARD] posted Season ${data.season} Week ${data.week} board ${boardMsg.id}`);
    return;
  }

  boardMsg = keep;
  if (!lastContentKey) {
    // First tick after a restart: compare against what's actually posted.
    const old = keep.embeds[0];
    lastContentKey = `${old.title}\n${old.description || ""}`;
  }
  if (contentKey !== lastContentKey) {
    await keep.edit({ embeds: [embed] });
    lastContentKey = contentKey;
    console.log(`[BOARD] updated Season ${data.season} Week ${data.week} board`);
  }
}

// One tick at a time; a request that arrives mid-tick runs once more after.
async function run(opts = {}) {
  if (running) { rerun = true; return; }
  running = true;
  try {
    await tick(opts);
  } catch (err) {
    console.error(`[BOARD] tick failed: ${err.message}`);
  } finally {
    running = false;
    if (rerun) { rerun = false; setTimeout(() => run({ fresh: true }), 1_000); }
  }
}

/** Refresh now (awaits the tick); `fresh` re-reads ScheduledGame uncached. */
export function refreshScheduleBoard({ fresh = true } = {}) {
  if (!ENABLED || !client) return Promise.resolve();
  return run({ fresh });
}

/** Refresh soon with fresh schedule data (called after a #schedule post is saved). */
export function nudgeScheduleBoard() {
  if (!ENABLED || !client) return;
  setTimeout(() => run({ fresh: true }), 2_000);
}

export function startScheduleBoard(c) {
  if (!ENABLED) {
    console.log("[BOARD] schedule board disabled (SCHEDULE_BOARD_ENABLED=false)");
    return;
  }
  client = c;
  console.log(`[BOARD] schedule board starting — channel ${CHANNEL_ID}, every ${POLL_MS / 1000}s`);
  setTimeout(() => run(), 25_000);
  setInterval(() => run(), POLL_MS);
}
