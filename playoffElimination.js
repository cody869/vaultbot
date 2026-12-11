// playoffElimination.js — copy of the Vault app's
// base44/shared/playoffElimination.js (also src/lib/playoffElimination.js).
// KEEP IN SYNC: the app uses settledTeams() for Week Central's "No playoff
// impact" games and for the week-advance announcement (announceWeekAdvance),
// and /scores uses it here for the same weeks-17/18 category, so all three
// must agree on which games don't matter.
//
// Playoff elimination on record alone (Nov 2026).
// A team is eliminated once it can't win its division AND either
//   (a) 7+ conference teams already have more points than its ceiling, or
//   (b) every seat is spoken for: teams that have clinched a berth, plus one
//       seat for each division with no clinched team (its winner gets in
//       whatever its record).
// Points = 2 per win, 1 per tie. Tiebreakers are ignored, so a team is only
// called eliminated when it is out no matter how they fall.

export const REGULAR_SEASON_GAMES = 17;

const DIVISIONS = {
  'AFC East': ['bills', 'dolphins', 'patriots', 'jets'],
  'AFC North': ['ravens', 'steelers', 'browns', 'bengals'],
  'AFC South': ['texans', 'colts', 'titans', 'jaguars'],
  'AFC West': ['chiefs', 'raiders', 'chargers', 'broncos'],
  'NFC East': ['cowboys', 'eagles', 'commanders', 'giants'],
  'NFC North': ['packers', 'vikings', 'bears', 'lions'],
  'NFC South': ['saints', 'buccaneers', 'falcons', 'panthers'],
  'NFC West': ['49ers', 'rams', 'seahawks', 'cardinals'],
};
const ALIAS = { redskins: 'commanders', washington: 'commanders', team: 'commanders' };

/** Team key from any stored name ("Detroit Lions", "Lions", "DET" not supported). */
export function teamKey(name) {
  const k = String(name || '').trim().split(/\s+/).pop()?.toLowerCase() || '';
  return ALIAS[k] || k;
}

const isPlayed = (g) => Number(g.status) === 2 || Number(g.status) === 3 ||
  (g.user1_score || 0) + (g.user2_score || 0) > 0;

/**
 * @param games every Game row of the season
 * @returns Set of team keys (see teamKey) that are eliminated from the playoffs
 */
export function eliminatedTeams(games, totalGames = REGULAR_SEASON_GAMES) {
  const rec = standings(games);
  return computeRace(rec, totalGames).eliminated;
}

/**
 * Teams whose final regular-season games can't matter for the playoffs:
 * eliminated teams plus clinched teams whose SEED is locked on record alone.
 * A game between two such teams has no playoff implications.
 */
export function settledTeams(games, totalGames = REGULAR_SEASON_GAMES) {
  const { eliminated, locked } = computeRace(standings(games), totalGames);
  return new Set([...eliminated, ...locked]);
}

function standings(games) {
  const rec = {};
  Object.values(DIVISIONS).flat().forEach((k) => { rec[k] = { w: 0, l: 0, t: 0 }; });
  for (const g of games) {
    if (!isPlayed(g) || Number(g.week) > 18) continue;
    const h = teamKey(g.homeTeam), a = teamKey(g.awayTeam);
    if (!rec[h] || !rec[a]) continue;
    const hs = g.user1_score || 0, as = g.user2_score || 0;
    const homeWon = Number(g.status) === 3 || (Number(g.status) !== 2 && hs > as);
    const awayWon = Number(g.status) === 2 || (Number(g.status) !== 3 && as > hs);
    if (homeWon) { rec[h].w++; rec[a].l++; } else if (awayWon) { rec[a].w++; rec[h].l++; } else { rec[h].t++; rec[a].t++; }
  }
  return rec;
}

function computeRace(rec, totalGames) {
  const team = (k) => {
    const r = rec[k];
    const played = r.w + r.l + r.t;
    const points = 2 * r.w + r.t;
    return { key: k, points, maxPoints: points + 2 * Math.max(0, totalGames - played) };
  };
  const out = new Set();
  const locked = new Set();
  for (const conf of ['AFC', 'NFC']) {
    const divs = Object.entries(DIVISIONS).filter(([d]) => d.startsWith(conf)).map(([, keys]) => keys.map(team));
    const all = divs.flat();
    const clinched = new Set(all.filter((t) => {
      const div = divs.find((d) => d.some((x) => x.key === t.key));
      const rivals = div.filter((x) => x.key !== t.key);
      const clinchedDiv = rivals.every((r) => t.points > r.maxPoints);
      const canMatch = all.filter((x) => x.key !== t.key && x.maxPoints >= t.points).length;
      return clinchedDiv || canMatch < 7;
    }).map((t) => t.key));
    const openDivisionSeats = divs.filter((d) => !d.some((t) => clinched.has(t.key))).length;
    for (const t of all) {
      const div = divs.find((d) => d.some((x) => x.key === t.key));
      const leaderPts = Math.max(...div.map((x) => x.points));
      const elimDiv = t.maxPoints < leaderPts;
      if (!elimDiv) continue;
      const lockedAhead = all.filter((x) => x.key !== t.key && x.points > t.maxPoints).length;
      const clinchedOthers = [...clinched].filter((k) => k !== t.key).length;
      if (lockedAhead >= 7 || clinchedOthers + openDivisionSeats >= 7) out.add(t.key);
    }

    // Seed locked (record alone, ties never count as settled):
    //  - the team has clinched a berth and its group is fixed: division
    //    winner (clinched the division) or wild card (clinched a berth but
    //    can't win the division);
    //  - division winner: in every other division, all teams that can still
    //    win it finish strictly ahead of this team or all strictly behind;
    //  - wild card: every other team that could still be a wild card finishes
    //    strictly behind, or strictly ahead AND is itself a certain wild card.
    const divOf = (k) => divs.find((d) => d.some((x) => x.key === k));
    const clinchedDivision = (t) => divOf(t.key).filter((x) => x.key !== t.key).every((r) => t.points > r.maxPoints);
    const elimDivision = (t) => t.maxPoints < Math.max(...divOf(t.key).map((x) => x.points));
    const ahead = (x, t) => x.points > t.maxPoints;
    const behind = (x, t) => x.maxPoints < t.points;
    const certainWildCard = (x) => clinched.has(x.key) && elimDivision(x);
    for (const t of all) {
      if (!clinched.has(t.key)) continue;
      if (clinchedDivision(t)) {
        const ok = divs.filter((d) => d !== divOf(t.key)).every((d) => {
          const contenders = d.filter((x) => !elimDivision(x));
          return contenders.every((x) => ahead(x, t)) || contenders.every((x) => behind(x, t));
        });
        if (ok) locked.add(t.key);
      } else if (elimDivision(t)) {
        const rivals = all.filter((x) => x.key !== t.key && !out.has(x.key) && !clinchedDivision(x));
        const ok = rivals.every((x) => behind(x, t) || (ahead(x, t) && certainWildCard(x)));
        if (ok) locked.add(t.key);
      }
    }
  }
  return { eliminated: out, locked };
}

// ---------------------------------------------------------------------------
// BOT-ONLY ADDITION (not in the app's copy). Everything above is verbatim from
// the app; this export only re-derives, with the same rule, the per-team flags
// the weekly digest's seed race shows. If the app's rule changes, update the
// copy above and this together.

/**
 * @param games every Game row of the season
 * @returns {{ eliminated: Set<string>, clinchedBerth: Set<string>,
 *            clinchedDivision: Set<string>, locked: Set<string> }} team keys (teamKey)
 */
export function raceStatus(games, totalGames = REGULAR_SEASON_GAMES) {
  const rec = standings(games);
  const { eliminated, locked } = computeRace(rec, totalGames);
  const team = (k) => {
    const r = rec[k];
    const played = r.w + r.l + r.t;
    const points = 2 * r.w + r.t;
    return { key: k, points, maxPoints: points + 2 * Math.max(0, totalGames - played) };
  };
  const clinchedBerth = new Set();
  const clinchedDivision = new Set();
  for (const conf of ['AFC', 'NFC']) {
    const divs = Object.entries(DIVISIONS).filter(([d]) => d.startsWith(conf)).map(([, keys]) => keys.map(team));
    const all = divs.flat();
    for (const t of all) {
      const div = divs.find((d) => d.some((x) => x.key === t.key));
      const rivals = div.filter((x) => x.key !== t.key);
      const clinchedDiv = rivals.every((r) => t.points > r.maxPoints);
      const canMatch = all.filter((x) => x.key !== t.key && x.maxPoints >= t.points).length;
      if (clinchedDiv) clinchedDivision.add(t.key);
      if (clinchedDiv || canMatch < 7) clinchedBerth.add(t.key);
    }
  }
  return { eliminated, clinchedBerth, clinchedDivision, locked };
}

