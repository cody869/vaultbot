// scorebugHelper.js
//
// Turns a getScores() result into a set of Discord attachments -- one
// scorebug card per completed game. Reuses abbrFromName (emoji.js) so team
// name resolution stays in the one place the rest of the bot already trusts,
// rather than re-guessing it here.

import { AttachmentBuilder } from "discord.js";
import { renderScorebugCard } from "./scorebugCard.js";
import { abbrFromName, normalizeAbbr } from "./emoji.js";
import { list, getPlayersByNames, lookupPlayerForTrade, getRecapArt } from "./vault.js";
import { TEAMS } from "./teamLogos.js";

// Discord allows up to 10 file attachments per message. A full week's slate
// can run past that, so cards are capped and the rest still show up in the
// text embed as usual -- nothing is silently dropped, just not imaged.
const MAX_CARDS_PER_MESSAGE = 10;

// A game is "final" once it has real scores -- but this league's export
// uses 0-0 as the not-yet-played placeholder, not null, so a null check
// alone isn't enough. A genuine 0-0 final is effectively impossible in
// football, so treating 0-0 as "not played" is a safe, simple signal given
// there's no separate played/unplayed flag in the data.
export function isGameFinal(scoreA, scoreB) {
  if (scoreA == null || scoreB == null) return false;
  if (scoreA === 0 && scoreB === 0) return false;
  return true;
}

function recordFor(standingsRows, teamAbbr) {
  const row = standingsRows.find(
    (r) => (r.team_abbrName || "").toUpperCase() === teamAbbr
  );
  if (!row) return undefined;
  const { wins = 0, losses = 0, ties = 0 } = row;
  return ties ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`;
}

// Game.scheduleId links to WeeklyStats.schedule_id -- confirmed against the
// live entity schemas, not guessed. team_abbrName lives directly on each
// WeeklyStats row (no roster join needed).
//
// schedule_id is NOT globally unique on its own -- confirmed live: the same
// schedule_id (545784077) was reused for two entirely unrelated games,
// season 84 week 15 (Chargers @ 49ers) and season 85 week 1 (Eagles @
// Patriots). That collision let an unrelated game's stats leak into this
// one's contributor strip (Brock Purdy/De'Zhaun Stribling showing up on an
// Eagles @ Patriots scorebug). WeeklyStats.season_index/week_index are what
// actually disambiguate -- both rows share schedule_id but season_index
// 84 vs 85 and week_index 15 vs 1. Every row is now required to match the
// game's season_number/week too, not just schedule_id+cycle.
//
// Server-side filters aren't always honored (same caveat vault.js's other
// readers work around), so this tries a narrow request first and re-checks
// every row in memory regardless -- a false-positive from an ignored filter
// never slips through. Shared by getGameContributors() and
// getGameStatsCompleteness() so a caller checking both only fetches once.
async function fetchGameStatsRows(scheduleId, cycle, seasonNumber, week) {
  if (scheduleId == null) return [];

  const matches = (r) =>
    r.schedule_id === scheduleId &&
    r.season_index === seasonNumber &&
    r.week_index === week;

  let rows;
  try {
    rows = await list("WeeklyStats", { schedule_id: scheduleId });
    rows = rows.filter(matches);
  } catch (err) {
    console.error(`[SCOREBUG] WeeklyStats fetch failed: ${err.message}`);
    return [];
  }

  if (!rows.length) {
    // Narrow filter came back empty -- Base44 filters aren't always
    // honored, so fall back to a cycle-scoped broad fetch and filter here.
    try {
      const broad = await list("WeeklyStats", { cycle }, { limit: 5000 });
      rows = broad.filter(matches);
    } catch (err) {
      console.error(`[SCOREBUG] WeeklyStats broad fetch failed: ${err.message}`);
      return [];
    }
  }
  return rows;
}

// The four categories a game's stat sync needs before a scorebug is safe to
// post, and the field that proves each one actually landed. One qualifying
// row is enough per category -- a real NFL game always has SOME player with
// a pass attempt, a rush attempt, a catch, and a tackle, so an empty
// category here means the export sync hasn't finished, not that the
// category was legitimately empty. Field names match fantasyConfig.js's
// STAT_FIELDS primary keys (verified against the live WeeklyStats schema).
const COMPLETENESS_FIELDS = {
  passing: "pass_att",
  rushing: "rush_att",
  receiving: "rec_catches",
  defense: "def_total_tackles",
};

/**
 * Whether every one of passing/rushing/receiving/defense has synced into
 * WeeklyStats for this game yet. Used to hold a scorebug post back rather
 * than send it with an incomplete stat strip -- confirmed live: cards were
 * going out before all four categories had landed.
 */
export async function getGameStatsCompleteness(scheduleId, cycle, seasonNumber, week) {
  const rows = await fetchGameStatsRows(scheduleId, cycle, seasonNumber, week);
  const missing = Object.entries(COMPLETENESS_FIELDS)
    .filter(([, field]) => !rows.some((r) => (r[field] ?? 0) > 0))
    .map(([name]) => name);
  return { complete: missing.length === 0, missing };
}

const n = (v) => Number(v) || 0;
const many = (v, one, more = `${one}s`) => `${n(v)} ${n(v) === 1 ? one : more}`;
const LINES = {
  pass: (r) => `${n(r.pass_yds)} yds, ${n(r.pass_tds)} TD, ${n(r.pass_ints)} INT`,
  rush: (r) => `${many(r.rush_att, "rush", "rushes")}, ${n(r.rush_yds)} yds, ${n(r.rush_tds)} TD`,
  rec: (r) => `${many(r.rec_catches, "catch", "catches")}, ${n(r.rec_yds)} yds, ${n(r.rec_tds)} TD`,
  def: (r) =>
    [
      many(r.def_total_tackles, "tackle"),
      n(r.def_sacks) && many(r.def_sacks, "sack"),
      n(r.def_ints) && `${n(r.def_ints)} INT`,
      n(r.def_forced_fum) && many(r.def_forced_fum, "forced fumble"),
      n(r.def_tds) && `${n(r.def_tds)} TD`,
    ].filter(Boolean).slice(0, 4).join(", "),
};

// How much a player did in a game, by the part of it they did most in.
function impact(r) {
  const parts = {
    pass: n(r.pass_yds) * 0.04 + n(r.pass_tds) * 4 - n(r.pass_ints) * 2,
    rush: n(r.rush_yds) * 0.1 + n(r.rush_tds) * 6,
    rec: n(r.rec_yds) * 0.1 + n(r.rec_tds) * 6,
    def: n(r.def_total_tackles) * 0.5 + n(r.def_sacks) * 4 + n(r.def_ints) * 5 + n(r.def_forced_fum) * 3 + n(r.def_tds) * 6,
  };
  const main = Object.keys(parts).reduce((a, b) => (parts[b] > parts[a] ? b : a));
  return { total: Object.values(parts).reduce((a, b) => a + b, 0), line: LINES[main](r) };
}

/** The name of a playoff week, or null in the regular season. `abbr` is either team: it names the conference title game. */
export function playoffRound(week, abbr) {
  switch (Number(week)) {
    case 19: return "Wild Card Round";
    case 20: return "Divisional Round";
    case 21: return `${TEAMS[normalizeAbbr(abbr)]?.conf ?? "Conference"} Championship`;
    case 22: return "Pro Bowl";
    case 23: return "Super Bowl";
    default: return null;
  }
}

/**
 * Who a playoff card shows: the winner's best player (the star), their next
 * best, and the loser's best. Any of them is null when that team has no stats.
 */
export function playoffPerformers(rows, winner, loser) {
  const best = (abbr) =>
    rows
      .filter((r) => normalizeAbbr(r.team_abbrName) === normalizeAbbr(abbr))
      .map((r) => ({ name: r.player_full_name, rosterId: r.roster_id, ...impact(r) }))
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total);
  const [star = null, second = null] = best(winner);
  return { star, second, other: best(loser)[0] ?? null };
}

/** What the final score card needs for one game, beyond the two teams. */
export async function getCardDetails(g, teamA, teamB) {
  const round = playoffRound(g.week, teamA.abbr);
  if (!round) return { contributors: await getGameContributors(g.scheduleId, g.cycle, g.season, g.week) };
  const performers = playoffPerformers(await fetchGameStatsRows(g.scheduleId, g.cycle, g.season, g.week), teamA.abbr, teamB.abbr);
  const { star } = performers;
  if (star) {
    try {
      const found = await getPlayersByNames([star.name]);
      star.player =
        [...found.values()].find((p) => String(p.madden_roster_id) === String(star.rosterId)) ??
        lookupPlayerForTrade(found, star.name, TEAMS[normalizeAbbr(teamA.abbr)]?.fullName);
      star.art = await getRecapArt(star.player);
    } catch (err) {
      console.error(`[SCOREBUG] star lookup failed: ${err.message}`); // the card falls back to the team logo
    }
  }
  return { round, performers };
}

// Top passer/rusher/receiver for one game, read from WeeklyStats.
export async function getGameContributors(scheduleId, cycle, seasonNumber, week) {
  const rows = await fetchGameStatsRows(scheduleId, cycle, seasonNumber, week);
  if (!rows.length) return [];

  const topBy = (field, qualifyField) => {
    const qualifying = rows.filter((r) => (r[qualifyField] ?? 0) > 0);
    if (!qualifying.length) return null;
    return qualifying.reduce((best, r) =>
      (r[field] ?? 0) > (best[field] ?? 0) ? r : best
    );
  };

  const contributors = [];

  const passer = topBy("pass_yds", "pass_att");
  if (passer) {
    contributors.push({
      name: passer.player_full_name,
      team: passer.team_abbrName,
      line: LINES.pass(passer),
    });
  }

  const rusher = topBy("rush_yds", "rush_att");
  if (rusher) {
    contributors.push({
      name: rusher.player_full_name,
      team: rusher.team_abbrName,
      line: LINES.rush(rusher),
    });
  }

  const receiver = topBy("rec_yds", "rec_catches");
  if (receiver) {
    contributors.push({
      name: receiver.player_full_name,
      team: receiver.team_abbrName,
      line: LINES.rec(receiver),
    });
  }

  return contributors;
}

/**
 * @param {{season: number, week: number, games: Array}} scoresData - from getScores()
 * @param {Array} standingsRows - from (await getStandings(scoresData.season)).rows
 * @returns {Promise<import('discord.js').AttachmentBuilder[]>}
 */
export async function buildScorebugAttachments(scoresData, standingsRows) {
  const { week, games } = scoresData;
  const attachments = [];

  for (const g of games) {
    if (attachments.length >= MAX_CARDS_PER_MESSAGE) break;
    // Only completed games have a real final score to show.
    if (!isGameFinal(g.homeScore, g.awayScore)) continue;

    const homeAbbr = abbrFromName(g.home);
    const awayAbbr = abbrFromName(g.away);
    if (!homeAbbr || !awayAbbr) {
      console.warn(`[SCOREBUG] could not resolve abbreviation for "${g.home}" / "${g.away}", skipping card`);
      continue;
    }

    // Winner goes on the left (teamA), matching the design's winner/loser
    // color and layout convention. Ties fall back to home-left.
    const homeWon = g.homeScore >= g.awayScore;
    const teamA = homeWon
      ? { abbr: homeAbbr, score: g.homeScore, record: recordFor(standingsRows, homeAbbr) }
      : { abbr: awayAbbr, score: g.awayScore, record: recordFor(standingsRows, awayAbbr) };
    const teamB = homeWon
      ? { abbr: awayAbbr, score: g.awayScore, record: recordFor(standingsRows, awayAbbr) }
      : { abbr: homeAbbr, score: g.homeScore, record: recordFor(standingsRows, homeAbbr) };

    try {
      const details = await getCardDetails({ scheduleId: g.scheduleId, cycle: g.cycle, season: scoresData.season, week }, teamA, teamB);
      const png = await renderScorebugCard({ week, teamA, teamB, ...details });
      attachments.push(
        new AttachmentBuilder(png, {
          name: `scorebug-${awayAbbr}-${homeAbbr}-wk${week ?? "x"}.png`,
        })
      );
    } catch (err) {
      // One bad logo fetch or render shouldn't take down the whole /scores
      // reply -- log it and just skip that game's card.
      console.error(`[SCOREBUG] render failed for ${g.away} @ ${g.home}:`, err.message);
    }
  }

  return attachments;
}
