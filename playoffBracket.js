// playoffBracket.js — the bracket behind /playoffs.
//
// Before the playoffs it is a projection: the seeds as they stand, with the
// wild card games they would make. Once the real games are on the schedule
// it follows those, and fills a later round as soon as its teams are known.

import { list } from './vault.js';
import { TEAMS } from './teamLogos.js';
import { raceStatus, teamKey } from './playoffElimination.js';
import { abbr, isPlayed, winner, records, maddenSeeds } from './digestData.js';

const DIVISIONS = ['East', 'North', 'South', 'West'];
const pct = (r) => { const n = r.w + r.l + r.t; return n ? (r.w + r.t / 2) / n : 0; };

/** Seeds 1-7 for one conference. Uses Madden's own when they are complete; partway through a week two teams can share one. */
function seedConference(teams, madden) {
  const order = teams.filter((r) => madden[r.abbr]).sort((a, b) => madden[a.abbr] - madden[b.abbr]);
  const complete = order.length === 7 && order.every((r, i) => madden[r.abbr] === i + 1);
  const best = (a, b) => pct(b) - pct(a) || (madden[a.abbr] ?? 99) - (madden[b.abbr] ?? 99) || (b.pf - b.pa) - (a.pf - a.pa);
  const leaders = DIVISIONS.map((d) => teams.filter((r) => TEAMS[r.abbr].div === d).sort(best)[0]).filter(Boolean).sort(best);
  const seeded = complete ? order : [...leaders, ...teams.filter((r) => !leaders.includes(r)).sort(best).slice(0, 3)];
  return { seeded, others: teams.filter((r) => !seeded.includes(r)).sort(best) };
}

/**
 * @param {object} o  { season, games (that season's Game rows), seeds ({ABBR: 1-7} from Madden) }
 * A side is { abbr, seed } or null while unknown. A game is { home, away, hs, as, won: 'home'|'away'|null }.
 */
export function buildBracket({ season, games, seeds: madden }) {
  const real = games.filter((g) => abbr(g.homeTeam) && abbr(g.awayTeam));
  const rec = records(real, 18);
  const regular = real.filter((g) => g.week <= 18);
  const played = regular.filter(isPlayed);
  const week = played.length ? Math.max(...played.map((g) => g.week)) : 0;
  const started = real.some((g) => g.week === 19);
  const race = started ? null : raceStatus(regular);

  const conferences = ['AFC', 'NFC'].map((name) => {
    const { seeded, others } = seedConference(Object.values(rec).filter((r) => TEAMS[r.abbr].conf === name), madden);
    const side = (a) => { const i = seeded.findIndex((r) => r.abbr === a); return { abbr: a, seed: i < 0 ? null : i + 1 }; };
    const at = (n) => (seeded[n - 1] ? side(seeded[n - 1].abbr) : null);
    const game = (home, away, g) => {
      const done = g && isPlayed(g), w = done ? winner(g) : null;
      return { home, away, hs: done ? g.user1_score || 0 : null, as: done ? g.user2_score || 0 : null, won: w === 'tie' ? null : w };
    };
    const actual = (wk) => real.filter((g) => g.week === wk && TEAMS[abbr(g.homeTeam)].conf === name && TEAMS[abbr(g.awayTeam)].conf === name)
      .map((g) => game(side(abbr(g.homeTeam)), side(abbr(g.awayTeam)), g));
    const won = (g) => (g?.won ? g[g.won] : null);
    const bySeed = (list) => [...list].sort((a, b) => (a.seed ?? 9) - (b.seed ?? 9));

    let wild = actual(19);
    if (!wild.length) wild = [[4, 5], [3, 6], [2, 7]].map(([h, a]) => game(at(h), at(a)));
    let div = actual(20);
    if (div.length < 2) {
      // The top seed gets the lowest seed left.
      const through = wild.map(won);
      const left = started && wild.length === 3 && through.every(Boolean) ? bySeed(through) : [];
      const made = [game(at(1), left[2] ?? null), game(left[0] ?? null, left[1] ?? null)];
      const has = (g, a) => a && [g.home?.abbr, g.away?.abbr].includes(a);
      div = div.length ? [...div, ...made.filter((m) => !div.some((d) => has(d, m.home?.abbr) || has(d, m.away?.abbr)))].slice(0, 2) : made;
    }
    const top = at(1)?.abbr;
    const holds = (g, a) => a && (g.home?.abbr === a || g.away?.abbr === a);
    div.sort((a, b) => Number(holds(b, top)) - Number(holds(a, top)));
    let title = actual(21)[0];
    if (!title) {
      const two = div.map(won);
      const s = two.every(Boolean) ? bySeed(two) : two;
      title = game(s[0], s[1]);
    }
    // Put each wild card game next to the game its winner went to, so the lines are true.
    const firstGame = wild.find((g) => holds(div[0], won(g)?.abbr));
    if (firstGame) wild = [firstGame, ...wild.filter((g) => g !== firstGame)];

    const row = (r) => ({ abbr: r.abbr, w: r.w, l: r.l, t: r.t });
    return {
      name, bye: at(1), wild, div, title, champion: won(title),
      records: Object.fromEntries(seeded.map((r) => [r.abbr, row(r)])),
      clinched: race ? seeded.filter((r) => race.clinchedBerth.has(teamKey(TEAMS[r.abbr].name))).map((r) => r.abbr) : [],
      hunt: race ? others.filter((r) => !race.eliminated.has(teamKey(TEAMS[r.abbr].name))).slice(0, 4).map(row) : [],
    };
  });

  const [afc, nfc] = conferences;
  const sb = real.find((g) => g.week === 23);
  let final = { home: nfc.champion, away: afc.champion, hs: null, as: null, won: null };
  if (sb) {
    // Keep the AFC on the left whoever is listed as home.
    const flip = TEAMS[abbr(sb.homeTeam)].conf === 'AFC', done = isPlayed(sb), w = done ? winner(sb) : null;
    const scores = done ? [sb.user1_score || 0, sb.user2_score || 0] : [null, null];
    const seedOf = (a) => [...conferences.flatMap((c) => [c.bye, ...c.wild.flatMap((g) => [g.home, g.away])])].find((s) => s?.abbr === a)?.seed ?? null;
    const [n, a] = flip ? [sb.awayTeam, sb.homeTeam] : [sb.homeTeam, sb.awayTeam];
    final = {
      home: { abbr: abbr(n), seed: seedOf(abbr(n)) }, away: { abbr: abbr(a), seed: seedOf(abbr(a)) },
      hs: scores[flip ? 1 : 0], as: scores[flip ? 0 : 1],
      won: w === null || w === 'tie' ? null : (w === 'home') !== flip ? 'home' : 'away',
    };
  }
  return { season, week, weekOver: !regular.some((g) => g.week === week && !isPlayed(g)), projected: !started, conferences, final, champion: final.won ? final[final.won] : null };
}

/** Plain-words version, for the image's alt text. */
export function describeBracket(b) {
  const nick = (s) => (s ? TEAMS[s.abbr].name : 'to be decided');
  if (b.champion) return `Season ${b.season} playoff bracket. ${nick(b.champion)} won the Super Bowl ${Math.max(b.final.hs, b.final.as)}-${Math.min(b.final.hs, b.final.as)}.`;
  const first = b.conferences.map((c) => `${c.name}: ${nick(c.bye)} have the bye; ${c.wild.map((g) => `${nick(g.away)} at ${nick(g.home)}${g.hs != null ? ` (${g.as}-${g.hs})` : ''}`).join(', ')}.`);
  return `Season ${b.season} playoff bracket${b.projected ? ' if the playoffs started today' : ''}. ${first.join(' ')}`;
}

/** The bracket for a season, or null when it has no games on file. */
export async function getBracket(season) {
  const games = (await list('Game', {}, { reuse: true })).filter((g) => g.season_number === season);
  if (!games.some(isPlayed)) return null;
  return buildBracket({ season, games, seeds: await maddenSeeds(season) });
}
