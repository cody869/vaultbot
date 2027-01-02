// digestData.js — builds the model the weekly digest card (digestFrontPage.js)
// draws from one WeeklyDigest record plus live Vault data.
//
// The digest record supplies the writing and the hand-picked items (headline,
// game of the week, players of the week, stat leaders, spotlight, next week).
// Everything else comes straight from the Vault so the card can't drift from
// the scoreboard: the week's finals from Game, owners from LeagueMember,
// records from Game results, seeds from Madden's TeamStat, clinch/elimination
// marks from playoffElimination.js, and POTW headshots from the EA portrait
// of the matching Player row.
//
// Every lookup is best-effort: a failed fetch drops that section from the
// card rather than failing the post.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  list, pollCached, getLeagueMembers, memberDisplayName, getPlayoffPicture,
  getPlayersByNames, lookupPlayerForTrade,
} from './vault.js';
import { abbrFromName, normalizeAbbr } from './emoji.js';
import { TEAMS } from './teamLogos.js';
import { raceStatus, teamKey } from './playoffElimination.js';
import { loadPortrait } from './playerCard.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLAYERS_DIR = path.join(__dirname, 'players');

// Game.week numbering: 1-18 regular season, then the playoff rounds.
const ROUND = { 19: 'Wild Card', 20: 'Divisional', 21: 'Conference', 22: 'Pro Bowl', 23: 'Super Bowl' };
const RACE_FROM_WEEK = 13; // division leaders before this, seed race from it

export const weekLabel = (w) => ROUND[w] || `Week ${w}`;
const nextWeekOf = (w) => (w === 21 ? 23 : w + 1); // no Pro Bowl digest matchup

export const abbr = (name) => {
  const a = normalizeAbbr(abbrFromName(name || ''));
  return TEAMS[a] ? a : null;
};
export const isPlayed = (g) => [2, 3, 4].includes(Number(g.status)) || (g.user1_score || 0) + (g.user2_score || 0) > 0;
// Game status: 3 = home won, 2 = away won, 4 = tie (see vault.js isPlayedGame).
export function winner(g) {
  const s = Number(g.status), hs = g.user1_score || 0, as = g.user2_score || 0;
  if (s === 3) return 'home';
  if (s === 2) return 'away';
  if (s === 4 || hs === as) return 'tie';
  return hs > as ? 'home' : 'away';
}

// Full-body team art, one of players/ABBR.png, ABBR-2.png, ... at random.
function spriteFor(team) {
  if (!team) return null;
  try {
    const files = fs.readdirSync(PLAYERS_DIR).filter((f) => f === `${team}.png` || new RegExp(`^${team}-\\d+\\.png$`).test(f));
    if (!files.length) return null;
    const f = files[Math.floor(Math.random() * files.length)];
    return 'data:image/png;base64,' + fs.readFileSync(path.join(PLAYERS_DIR, f)).toString('base64');
  } catch {
    return null;
  }
}

async function safe(label, fn, fallback) {
  try {
    return await fn();
  } catch (err) {
    console.warn(`[DIGEST] ${label} failed: ${err.message}`);
    return fallback;
  }
}

// --- standings from Game results (regular season only) ------------------------

export function records(games, uptoWeek) {
  const rec = {};
  for (const a of Object.keys(TEAMS)) rec[a] = { abbr: a, w: 0, l: 0, t: 0, pf: 0, pa: 0 };
  for (const g of games) {
    if (!isPlayed(g) || g.week > Math.min(uptoWeek, 18)) continue;
    const h = abbr(g.homeTeam), a = abbr(g.awayTeam);
    if (!h || !a) continue;
    const hs = g.user1_score || 0, as = g.user2_score || 0, w = winner(g);
    rec[h].pf += hs; rec[h].pa += as; rec[a].pf += as; rec[a].pa += hs;
    if (w === 'home') { rec[h].w++; rec[a].l++; } else if (w === 'away') { rec[a].w++; rec[h].l++; } else { rec[h].t++; rec[a].t++; }
  }
  return rec;
}

const pts = (r) => 2 * r.w + r.t;
const byRecord = (a, b) => pts(b) - pts(a) || (b.pf - b.pa) - (a.pf - a.pa) || b.pf - a.pf;

// Madden's own seeds (TeamStat.seed), by abbreviation; empty if not set yet.
export async function maddenSeeds(season) {
  const pic = await getPlayoffPicture(season);
  const seeds = {};
  for (const c of pic.conferences || []) {
    for (const t of c.teams) {
      const a = normalizeAbbr(t.team_abbrName) || abbr(t.team_name);
      if (a && TEAMS[a] && t.seed >= 1 && t.seed <= 7) seeds[a] = t.seed;
    }
  }
  return seeds;
}

function divisionsPicture(rec) {
  return {
    phase: 'divisions',
    conferences: ['AFC', 'NFC'].map((conf) => ({
      name: conf,
      divisions: ['East', 'North', 'South', 'West'].map((d) => {
        const teams = Object.values(rec).filter((r) => TEAMS[r.abbr].conf === conf && TEAMS[r.abbr].div === d).sort(byRecord);
        return { name: d, leader: teams[0] };
      }).filter((d) => d.leader),
    })),
  };
}

function racePicture(rec, seeds, status) {
  const key = (a) => teamKey(TEAMS[a].name);
  const mark = (a) => {
    const k = key(a);
    if (status.clinchedDivision.has(k)) return 'div';
    if (status.clinchedBerth.has(k)) return 'in';
    if (status.eliminated.has(k)) return 'out';
    return null;
  };
  return {
    phase: 'race',
    conferences: ['AFC', 'NFC'].map((conf) => {
      const teams = Object.values(rec).filter((r) => TEAMS[r.abbr].conf === conf);
      let seeded = teams.filter((r) => seeds[r.abbr]).sort((a, b) => seeds[a.abbr] - seeds[b.abbr]);
      if (seeded.length !== 7 || new Set(seeded.map((r) => seeds[r.abbr])).size !== 7) {
        // No Madden seeds yet, or two teams share one partway through a week: division leaders 1-4 by record, then the best three others.
        const leaders = ['East', 'North', 'South', 'West']
          .map((d) => teams.filter((r) => TEAMS[r.abbr].div === d).sort(byRecord)[0]).sort(byRecord);
        const rest = teams.filter((r) => !leaders.includes(r)).sort(byRecord).slice(0, 3);
        seeded = [...leaders, ...rest];
      }
      const hunt = teams.filter((r) => !seeded.includes(r) && mark(r.abbr) !== 'out').sort(byRecord).slice(0, 3);
      const row = (r) => ({ ...r, status: mark(r.abbr) });
      return { name: conf, seeds: seeded.map(row), hunt: hunt.map(row) };
    }),
  };
}

function bracketPicture(games, season, uptoWeek, seeds) {
  const rounds = [];
  for (const w of [19, 20, 21, 23]) {
    if (w > nextWeekOf(uptoWeek)) break;
    const gs = games.filter((g) => g.season_number === season && g.week === w && abbr(g.homeTeam) && abbr(g.awayTeam));
    if (!gs.length) continue;
    rounds.push({
      name: ROUND[w],
      games: gs.map((g) => {
        const home = abbr(g.homeTeam), away = abbr(g.awayTeam), played = isPlayed(g) && w <= uptoWeek;
        return { home, away, hs: g.user1_score || 0, as: g.user2_score || 0, played, homeSeed: seeds[home], awaySeed: seeds[away] };
      }),
    });
  }
  return rounds.length ? { phase: 'bracket', rounds } : null;
}

// --- facts --------------------------------------------------------------------

const lastName = (n) => String(n || '').split(/\s+/).slice(-1)[0];

function factChips(d, vegasLeader) {
  const out = [];
  const dev = d.player_dev_upgrades || [];
  if (dev.length) {
    const names = dev.slice(0, 3).map((u) => `${lastName(u.player_fullName)} → ${u.to_trait}`).join(', ');
    out.push({ text: `${dev.length} dev upgrade${dev.length > 1 ? 's' : ''}: ${names}${dev.length > 3 ? '…' : ''}`, color: '#C084FC' });
  }
  const spd = d.speed_upgrades || [];
  if (spd.length) out.push({ text: `${spd.length} speed upgrade${spd.length > 1 ? 's' : ''}`, color: '#60A5FA' });
  if (d.trades_count) out.push({ text: `${d.trades_count} trade${d.trades_count > 1 ? 's' : ''} approved`, color: '#4ADE80' });
  if (d.suspensions_count) out.push({ text: `${d.suspensions_count} suspension${d.suspensions_count > 1 ? 's' : ''}`, color: '#F87171' });
  if (vegasLeader) out.push({ text: `Vegas leader: ${vegasLeader.name} ($${Math.round(vegasLeader.balance).toLocaleString('en-US')})`, color: '#D4A843' });
  return out;
}

async function getVegasLeader() {
  const wallets = await list('VegasWallet', {}, { limit: 500 });
  if (!wallets.length) return null;
  const season = Math.max(...wallets.map((w) => w.season_number ?? 0));
  const top = wallets.filter((w) => w.season_number === season).sort((a, b) => (b.balance ?? 0) - (a.balance ?? 0))[0];
  if (!top) return null;
  const members = await getLeagueMembers();
  return { name: memberDisplayName(members.find((m) => m.username === top.username) || { team_name: top.team_name }), balance: top.balance ?? 0 };
}

// --- model ---------------------------------------------------------------------

/** @param d a WeeklyDigest record (recap_type weekly) */
export async function buildDigestModel(d) {
  const season = d.season_number;
  const week = Number(d.week);

  const [allGames, members, seeds, vegasLeader] = await Promise.all([
    safe('games', () => pollCached('vegas:games', 55_000, () => list('Game', {}, { reuse: true })), []),
    safe('members', () => getLeagueMembers(), []),
    safe('seeds', () => maddenSeeds(season), {}),
    safe('vegas leader', () => getVegasLeader(), null),
  ]);
  const games = allGames.filter((g) => g.season_number === season);

  const ownerOf = {};
  for (const m of members) {
    const a = abbr(m.team_name);
    if (a) ownerOf[a] = memberDisplayName(m);
  }

  const weekGames = games
    .filter((g) => g.week === week && isPlayed(g) && abbr(g.homeTeam) && abbr(g.awayTeam))
    .map((g) => {
      const home = abbr(g.homeTeam), away = abbr(g.awayTeam);
      return { home, away, hs: g.user1_score || 0, as: g.user2_score || 0, winner: winner(g), homeOwner: ownerOf[home], awayOwner: ownerOf[away] };
    })
    // Closest games first reads well, but keep the schedule's order stable for equal margins.
    .sort((a, b) => Math.abs(a.hs - a.as) - Math.abs(b.hs - b.as));

  const tg = d.top_game;
  const topGame = tg && abbr(tg.home_team) && abbr(tg.away_team) ? {
    home: abbr(tg.home_team), away: abbr(tg.away_team), hs: tg.home_score ?? 0, as: tg.away_score ?? 0,
    homeOwner: tg.home_owner || ownerOf[abbr(tg.home_team)], awayOwner: tg.away_owner || ownerOf[abbr(tg.away_team)],
  } : null;

  // Players of the week, with EA headshots.
  const totw = d.team_of_the_week || {};
  const potwRaw = { offense: totw.offensive_player, defense: totw.defensive_player };
  const names = Object.values(potwRaw).filter(Boolean).map((p) => p.player_fullName);
  const playerMap = await safe('potw players', () => getPlayersByNames(names), new Map());
  const potw = {};
  for (const [k, p] of Object.entries(potwRaw)) {
    if (!p?.player_fullName) continue;
    const team = abbr(p.team_name);
    const row = lookupPlayerForTrade(playerMap, p.player_fullName, p.team_name);
    const photo = row?.portraitId ? await safe(`portrait ${p.player_fullName}`, () => loadPortrait(row.portraitId), null) : null;
    potw[k] = {
      name: p.player_fullName, position: p.position || row?.position || '', team, statLine: p.stat_line,
      points: p.points != null ? Number(p.points).toFixed(1).replace(/\.0$/, '') : null, result: p.result,
      photo, sprite: photo ? null : spriteFor(team),
    };
  }

  const LEADER_CAT = { passing: 'Passing', rushing: 'Rushing', receiving: 'Receiving', defense: 'Defense' };
  const leaders = (d.stat_leaders || []).filter((s) => s.player_fullName).map((s) => ({
    category: LEADER_CAT[String(s.category).toLowerCase()] || s.category, name: s.player_fullName, team: abbr(s.team_name), statLine: s.stat_line,
  }));

  const sp = d.spotlight;
  const spotlight = sp?.team_name && abbr(sp.team_name) ? {
    team: abbr(sp.team_name), owner: sp.owner, record: sp.record, pointDiff: sp.point_diff, result: sp.result,
    topPerformer: sp.top_performer, nextOpponent: sp.next_opponent, sprite: spriteFor(abbr(sp.team_name)),
  } : null;

  // Playoff picture for this point in the season.
  let picture = null;
  if (games.length) {
    const rec = records(games, week);
    if (week >= 19) picture = bracketPicture(games, season, week, seeds);
    else if (week >= RACE_FROM_WEEK) picture = racePicture(rec, seeds, raceStatus(games.filter((g) => g.week <= week)));
    else picture = divisionsPicture(rec);
  }

  const ng = d.next_game_of_week;
  const nextGame = ng && abbr(ng.home_team) && abbr(ng.away_team) ? {
    home: abbr(ng.home_team), away: abbr(ng.away_team), blurb: ng.blurb,
    homeOwner: ownerOf[abbr(ng.home_team)], awayOwner: ownerOf[abbr(ng.away_team)],
    ...(week >= 18 ? { homeSeed: seeds[abbr(ng.home_team)], awaySeed: seeds[abbr(ng.away_team)] } : {}),
  } : null;

  return {
    season, week, weekLabel: weekLabel(week), nextWeekLabel: weekLabel(nextWeekOf(week)),
    headline: d.headline, summary: d.summary, topGame, games: weekGames, potw, leaders, spotlight, picture, nextGame,
    facts: factChips(d, vegasLeader),
  };
}
