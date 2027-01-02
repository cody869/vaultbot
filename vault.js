// vault.js — reads XCFL Vault data from Base44.
// If BOT_EMAIL/BOT_PASSWORD are set, the bot logs in as that user and sends a
// bearer token (needed once the app requires login). Otherwise it falls back to
// anonymous reads (works only while the app is public).
import { abbrFromName, normalizeAbbr } from "./emoji.js";
import { FAIR_SIM_TEXT } from "./scheduleParser.js";
import { TEAMS as TEAM_META } from "./teamLogos.js";
import { pace, recordRetryAfter } from "./base44Pacer.js";
import { changes } from "./changeTracker.js";
import { TEAM_STAT_CATEGORIES, DEFAULT_TEAM_STAT_CATEGORY } from "./teamStatCategories.js";
import { settledTeams, teamKey } from "./playoffElimination.js";

const APP_ID = process.env.BASE44_APP_ID;
const SERVER = process.env.BASE44_SERVER_URL || "https://base44.app";

if (!APP_ID) {
  console.error("Missing BASE44_APP_ID in environment. See README.");
  process.exit(1);
}

// Current cycle comes from AppConfig (key/value rows), cached for a minute.
let _cycleCache = { at: 0, cycle: process.env.XCFL_CYCLE || "M26" };
const CYCLE_TTL_MS = 60_000;

export async function getCurrentCycle() {
  const now = Date.now();
  if (_cycleCache.at && now - _cycleCache.at < CYCLE_TTL_MS) {
    return _cycleCache.cycle;
  }

  try {
    const config = await list("AppConfig", {}, { reuse: true });
    // AppConfig stores key/value rows — find the current_cycle row.
    const row = config.find((c) => c.key === "current_cycle");
    if (row && row.value) {
      _cycleCache = { at: now, cycle: row.value };
      console.log(`[CYCLE] current_cycle = ${row.value}`);
      return row.value;
    }
    console.warn("[CYCLE] No current_cycle row found in AppConfig.");
  } catch (err) {
    console.error("[CYCLE] Could not read AppConfig:", err.message);
  }

  const fallback = process.env.XCFL_CYCLE || "M26";
  console.log(`[CYCLE] Falling back to ${fallback}`);
  return fallback;
}

// --- auth ----------------------------------------------------------------

let _token = null;

// Log in as the bot's dedicated user and cache the access token. Safe to call
// repeatedly; returns the token or null if no credentials are configured.
export async function botLogin() {
  const email = process.env.BOT_EMAIL;
  const password = process.env.BOT_PASSWORD;
  // A pre-issued token can be supplied directly instead of email/password.
  if (process.env.BASE44_TOKEN) {
    _token = process.env.BASE44_TOKEN;
    return _token;
  }
  if (!email || !password) return null;

  try {
    const res = await fetch(`${SERVER}/api/apps/${APP_ID}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-App-Id": APP_ID },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`Bot login failed: HTTP ${res.status} ${body.slice(0, 200)}`);
      _token = null;
      return null;
    }
    const data = await res.json().catch(() => null);
    _token = data?.access_token || null;
    if (_token) console.log("🔑 Bot authenticated to the Vault.");
    else console.error("Bot login returned no access_token.");
    return _token;
  } catch (err) {
    console.error("Bot login error:", err.message);
    _token = null;
    return null;
  }
}

// Build auth headers for a request, including the bearer token if we have one.
function authHeaders() {
  const h = { "Content-Type": "application/json", "X-App-Id": APP_ID };
  if (_token) h.Authorization = `Bearer ${_token}`;
  return h;
}

// Where changeTracker.js learns which tables changed.
changes.setSource(async () => {
  const doFetch = () => fetch(`${SERVER}/api/apps/${APP_ID}/changes`, { headers: authHeaders() });
  await pace();
  let res = await doFetch();
  if ((res.status === 401 || res.status === 403) && (process.env.BOT_EMAIL || process.env.BASE44_TOKEN)) {
    await botLogin();
    res = await doFetch();
  }
  return { status: res.status, body: await res.json().catch(() => null) };
});

/** The player's newest recap art as JPEG bytes, or null when there is none or the Vault can't say. */
export async function getRecapArt(player) {
  if (!player?.madden_roster_id) return null;
  try {
    const res = await fetch(
      `${SERVER}/api/apps/${APP_ID}/recap-art/${player.madden_roster_id}?player=${encodeURIComponent(player.player_fullName ?? "")}`,
      { headers: authHeaders(), signal: AbortSignal.timeout(6_000) }
    );
    if (!res.ok || !/^image\//.test(res.headers.get("content-type") ?? "")) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

// --- helpers -------------------------------------------------------------

// Generic short-TTL memoizer for a watcher's own periodic "scan the whole
// collection for anything new" call — NOT a cache on list() itself, and NOT
// safe for any read that needs guaranteed-fresh data right after a write
// (e.g. a claim-then-reread-to-verify-ownership pattern). Confirmed live: at
// least four watchers (news, suspension, trade voting, scorebug) each
// re-read their whole collection on every 60s tick with zero caching, and
// that steady-state volume was enough on its own to trip Base44's read-rate
// limit ("App entity read traffic volume limit exceeded") well after any
// restart-time burst had already cleared. Each watcher opts in explicitly
// at its own polling call site, with its own key and TTL — every other read
// (user-facing commands, write-verification reads) is untouched and stays
// fully live.
//
// Single-flight: the cache holds the in-flight PROMISE the instant a call
// starts, not just its eventual result — otherwise concurrent callers that
// arrive before the first resolves all see an empty cache and all fire
// their own redundant request. Confirmed live on the fantasy equivalent of
// this cache (fantasyStore.js's cachedList): several near-simultaneous
// calls each 429'd independently instead of one request serving all of
// them.
const _pollCaches = new Map();
export async function pollCached(key, ttlMs, fn) {
  const hit = _pollCaches.get(key);
  if (hit) {
    if (hit.promise) return hit.promise;
    if (Date.now() - hit.at < ttlMs) return hit.value;
  }

  const promise = fn();
  _pollCaches.set(key, { promise });

  try {
    const value = await promise;
    _pollCaches.set(key, { value, at: Date.now() });
    return value;
  } catch (err) {
    _pollCaches.delete(key);
    throw err;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Read an entity via the REST endpoint. `filter` is a plain object; it's sent
// as Base44's query params. Returns an array (possibly empty). Throws only on
// an actual network/HTTP failure — an empty entity returns []. If a request is
// rejected for auth (401/403) and we have credentials, it re-logs in once and
// retries. A 429 (rate limit) also gets a single bounded retry, honoring the
// server's own suggested wait — confirmed live: a redeploy's burst of
// boot-time reads (player cache warm, draft pool warm, every watcher's seed
// read) reliably 429s on the very first attempt, and previously just failed
// outright rather than waiting the few seconds Base44 itself asked for.
//
// `opts.reuse` returns the previous rows when the table hasn't changed since
// (see changeTracker.js). For polling only, never for a read that decides
// whether something was already posted.
export async function list(entity, filter = {}, { reuse = false, ...opts } = {}) {
  if (!reuse) return listLive(entity, filter, opts);
  return changes.read(entity, JSON.stringify(["vault", entity, filter, opts]), () => listLive(entity, filter, opts));
}

async function listLive(entity, filter, opts) {
  const doFetch = async () => {
    const url = new URL(`${SERVER}/api/apps/${APP_ID}/entities/${entity}`);
    for (const [k, v] of Object.entries(filter)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
    if (opts.sort) url.searchParams.set("sort", opts.sort);
    if (opts.limit) url.searchParams.set("limit", String(opts.limit));
    // "skip", not "offset" -- confirmed against the Base44 SDK's own
    // entities module (see fantasyStore.js's listEntity for the same note).
    if (opts.skip) url.searchParams.set("skip", String(opts.skip));
    return fetch(url, { headers: authHeaders() });
  };

  let res;
  try {
    await pace(); // bot-wide minimum spacing -- see base44Pacer.js
    res = await doFetch();
    // Token expired or app now requires auth — re-login once and retry.
    if ((res.status === 401 || res.status === 403) && (process.env.BOT_EMAIL || process.env.BASE44_TOKEN)) {
      await botLogin();
      res = await doFetch();
    }
    if (res.status === 429) {
      const body = await res.text().catch(() => "");
      // recordRetryAfter also marks the app-wide pause every watcher's
      // isRateLimited() check sees -- see base44Pacer.js.
      const waitMs = recordRetryAfter(body);
      console.warn(`[VAULT] 429 reading ${entity}, retrying in ${waitMs}ms`);
      await sleep(waitMs);
      res = await doFetch();
    }
  } catch (err) {
    console.error(`Network error reading ${entity}:`, err.message);
    throw new Error(`Could not reach the Vault for ${entity}.`);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`HTTP ${res.status} reading ${entity}: ${body.slice(0, 200)}`);
    throw new Error(`Could not reach the Vault for ${entity} (HTTP ${res.status}).`);
  }

  const data = await res.json().catch(() => null);
  // Endpoint may return an array directly or {entities:[...]} — handle both.
  const rows = Array.isArray(data)
    ? data
    : data && Array.isArray(data.entities)
    ? data.entities
    : [];

  // Normalize team_abbrName once here (Madden's raw export disagrees with
  // this codebase's canonical abbreviation for some teams, e.g. "AZ" vs
  // "ARI") so every consumer -- emoji lookup, display text, scorebug record
  // matching -- sees the same corrected value without its own fix.
  for (const row of rows) {
    if (row && typeof row.team_abbrName === "string" && row.team_abbrName) {
      row.team_abbrName = normalizeAbbr(row.team_abbrName);
    }
  }

  return rows;
}

// Server-side filters aren't always honored, so every read that matters is
// verified in memory. Tries the narrow (filtered) request first and falls back
// to a broad fetch when that comes back with nothing usable.
async function listMatching(entity, filter, matchFn, opts = {}) {
  try {
    const narrow = await list(entity, filter, { limit: opts.limit ?? 500 });
    const hits = narrow.filter(matchFn);
    if (hits.length) return hits;
  } catch (err) {
    console.error(`[${entity}] narrow read failed:`, err.message);
  }
  try {
    const broad = await list(entity, {}, { limit: opts.broadLimit ?? 5000 });
    return broad.filter(matchFn);
  } catch (err) {
    console.error(`[${entity}] broad read failed:`, err.message);
    return [];
  }
}

// Loose name comparison — handles case and the "F.LastName" short form that
// some imports use.
function nameMatches(candidate, fullName) {
  if (!candidate || !fullName) return false;
  const a = String(candidate).trim().toLowerCase();
  const b = String(fullName).trim().toLowerCase();
  if (a === b) return true;
  const parts = b.split(/\s+/);
  if (parts.length >= 2) {
    const short = `${parts[0][0]}.${parts[parts.length - 1]}`;
    if (a === short) return true;
  }
  return false;
}

// --- data accessors used by commands -------------------------------------

// Standings, derived from TeamStat (cumulative win/loss per team per week).
// TeamStat is keyed by Madden team_id and has one row per week, so we take the
// latest week's row per team in the target season, then join TeamMap for names.
export async function getStandings(seasonNumber) {
  const stats = await list("TeamStat");
  if (!stats.length) return { season: null, rows: [] };

  // Target season = explicit arg, else the highest season_index present.
  const season =
    seasonNumber ?? Math.max(...stats.map((s) => s.season_index ?? 0));

  // Keep only the latest-week row for each team in that season.
  const latestByTeam = new Map();
  for (const s of stats) {
    if (s.season_index !== season) continue;
    const prev = latestByTeam.get(s.team_id);
    if (!prev || (s.week_index ?? 0) > (prev.week_index ?? 0)) {
      latestByTeam.set(s.team_id, s);
    }
  }

  // Build team_id -> name lookup from TeamMap (non-fatal if it fails).
  let nameById = {};
  try {
    const teams = await list("TeamMap");
    for (const t of teams) {
      nameById[t.team_id] = {
        team_name: t.team_name ?? "",
        team_abbrName: t.team_abbrName ?? "",
      };
    }
  } catch {
    /* names just won't show */
  }

  // A real franchise can carry more than one team_id within the same
  // season -- confirmed live: Tampa Bay alone has 5 distinct TeamMap rows
  // on record, minted across several EA reconnects, and two of those ids
  // (776863750 and 775421958) both posted TeamStat rows for season 86 --
  // one stuck at week 3 (3-0) after its reconnect superseded it, the other
  // current through week 5 (5-0). Deduping only by team_id above can't
  // catch that (both ids are each "latest for themselves"), which is
  // exactly what put Tampa Bay on the board twice with two different
  // records. Collapse again by the NAME team_id resolves to, keeping
  // whichever id reached the later week.
  const latestByName = new Map();
  for (const s of latestByTeam.values()) {
    const info = nameById[s.team_id] ?? {};
    const key = (info.team_name || info.team_abbrName || String(s.team_id)).toLowerCase();
    const prev = latestByName.get(key);
    if (!prev || (s.week_index ?? 0) > (prev.week_index ?? 0)) {
      latestByName.set(key, s);
    }
  }

  const rows = [...latestByName.values()]
    .map((s) => {
      const info = nameById[s.team_id] ?? {};
      return {
        team_name: info.team_name ?? "",
        team_abbrName: info.team_abbrName ?? "",
        wins: s.total_wins ?? 0,
        losses: s.total_losses ?? 0,
        ties: s.total_ties ?? 0,
        seed: s.seed ?? null,
        points_for: s.off_pts_per_game ?? 0,
        points_against: s.def_pts_per_game ?? null,
        to_diff: s.to_diff ?? null,
      };
    })
    .sort(
      (a, b) =>
        b.wins - a.wins ||
        a.losses - b.losses ||
        (a.seed ?? 99) - (b.seed ?? 99)
    );

  return { season, rows };
}

// Playoff picture, split by conference. TeamStat's own `seed` is already
// computed per-conference by Madden/the export -- confirmed live: two
// different teams can carry the same seed number in the same week, which
// only makes sense if seed resets per conference (real NFL: seeds 1-7 per
// conference, 1-4 being the division winners). Neither TeamMap nor
// TeamStat carries a conference field though, so conference/division comes
// from the static real-NFL alignment table in teamLogos.js -- every team
// in this league is a real NFL franchise, so that mapping is exact.
export async function getPlayoffPicture(seasonNumber) {
  const { season, rows } = await getStandings(seasonNumber);
  if (!rows.length) return { season, conferences: [] };

  const cutoff = Number(process.env.PLAYOFF_TEAMS_PER_CONFERENCE) || 7;
  const byConf = { AFC: [], NFC: [] };
  const unresolved = [];

  for (const r of rows) {
    const meta = TEAM_META[(r.team_abbrName || "").toUpperCase()];
    if (!meta?.conf) {
      unresolved.push(r);
      continue;
    }
    byConf[meta.conf].push({ ...r, division: meta.div });
  }

  const conferences = ["AFC", "NFC"].map((name) => ({
    name,
    cutoff,
    teams: byConf[name].sort(
      (a, b) => (a.seed ?? 999) - (b.seed ?? 999) || (b.wins ?? 0) - (a.wins ?? 0)
    ),
  }));

  return { season, conferences, unresolved };
}

// A Game row counts as played once it has a completed status. Game holds the
// whole season's schedule up front, so status 1 means the matchup exists but
// hasn't been played yet (0-0 placeholder score), and status 0 is an
// unpopulated future-round slot (no real teams assigned). Confirmed live
// against every season's Game data: status 2/3 are decisive final results
// (some split that isn't strictly "2=regular, 3=playoff" -- both appear
// within the same regular-season week), and status 4 is a TIE (every
// status-4 row on record has equal home/away scores). Omitting 4 here made
// every tied game vanish from /scores instead of showing as final -- it
// landed in the "unplayed" bucket and either didn't render at all or showed
// up mislabeled as upcoming.
function isPlayedGame(g) {
  return g.status === 2 || g.status === 3 || g.status === 4;
}

// Unplayed Game rows for a season+week, enriched with whatever the schedule
// watcher (scheduleWatcher.js, reading the #schedule channel) has parsed for
// them. Takes the unplayed rows directly (already split out of the same
// Game fetch getScores did) rather than re-querying — Game is the single
// source for both played and upcoming matchups here, there's no separate
// "Schedule" data source to cross-reference.
async function getUpcomingForWeek(unplayedGames, season, wk, scheduledRowsIn = null) {
  if (!unplayedGames.length) return [];
  try {
    // ScheduledGame rows are keyed by season/week/team_a/team_b (see
    // scheduleWatcher.js) — one row per matchup, latest parse wins if a
    // message was edited and re-parsed more than once.
    //
    // Match keys are built from team ABBREVIATION, not raw name string:
    // Game stores full names ("Houston Texans") while ScheduledGame stores
    // nickname-only names ("Texans", from the team-emoji lookup) — comparing
    // those two strings directly never matches even when it's the same
    // team, so both sides go through abbrFromName() to normalize first.
    const scheduledRows = scheduledRowsIn ?? (await list("ScheduledGame", {}, { limit: 5000 }));
    const byMatchup = new Map();
    for (const r of scheduledRows) {
      if (r.season_number !== season || r.week !== wk) continue;
      const pair = [abbrFromName(r.team_a), abbrFromName(r.team_b)].filter(Boolean).sort().join("|");
      if (!pair) continue;
      const prev = byMatchup.get(pair);
      if (!prev || (r.parsed_at || "") > (prev.parsed_at || "")) byMatchup.set(pair, r);
    }

    return unplayedGames.map((g) => {
      const pair = [abbrFromName(g.homeTeam), abbrFromName(g.awayTeam)].filter(Boolean).sort().join("|");
      const sched = byMatchup.get(pair) || null;
      // A fair sim's stored clock is just when it was posted, not a kickoff,
      // so drop it: it then sorts after the timed games, like a forfeit.
      const timed = sched?.scheduled_time_text === FAIR_SIM_TEXT ? null : sched;
      return {
        home: g.homeTeam ?? "",
        away: g.awayTeam ?? "",
        status: sched?.scheduled_status ?? "unscheduled",
        timeText:
          sched?.scheduled_status === "forfeit"
            ? `FW${sched.forfeit_winner_team ? ` (${sched.forfeit_winner_team})` : ""}`
            : sched?.scheduled_time_text ?? null,
        // Raw parsed fields, for sorting the Upcoming section chronologically
        // (see scoresEmbed in embeds.js) — not just for display text.
        day: timed?.scheduled_day ?? null,
        hour24: timed?.scheduled_hour_24 ?? null,
        minute: timed?.scheduled_minute ?? null,
      };
    });
  } catch (err) {
    console.error("[SCORES] upcoming lookup failed:", err.message);
    return []; // non-fatal — completed games still show without this section
  }
}

// Scores for a given week (defaults to the latest week that has at least
// one COMPLETED game) in the latest season. Home team is user1, away is
// user2 by the export convention. Also returns `upcoming`: unplayed
// matchups in that same week, with whatever day/time the #schedule channel
// watcher has parsed for them.
//
// NOTE on the week default: Game holds the whole season's matchups up
// front (future weeks exist with status 1 and 0-0 scores before they're
// played), so defaulting to the single highest `week` number in the season
// — as this used to do — could land on a not-yet-played future week
// instead of the most recent actual results. Defaulting to the earliest
// not-yet-fully-played week fixes that (verified against real data: weeks
// 1-3 were entirely status 2/3, week 4 entirely status 1 — clean weekly
// boundaries, not a mix within one week — so "the current week" is the
// front line of play, not the last fully-resolved week or the season's
// max week number).
//
// opts.games / opts.scheduled let a caller that already holds those rows
// (the #schedule live board, scheduleBoard.js) skip re-reading them.
export async function getScores(week, seasonNumber, opts = {}) {
  const games = opts.games ?? (await list("Game"));
  if (!games.length) return { season: null, week: null, games: [], upcoming: [] };

  const season =
    seasonNumber ?? Math.max(...games.map((g) => g.season_number ?? 0));

  const inSeason = games.filter((g) => g.season_number === season);
  if (!inSeason.length) return { season, week: null, games: [], upcoming: [] };

  const unplayedWeeks = inSeason.filter((g) => !isPlayedGame(g)).map((g) => g.week ?? 0);
  const wk =
    week ?? (unplayedWeeks.length ? Math.min(...unplayedWeeks) : Math.max(...inSeason.map((g) => g.week ?? 0)));

  const wkAll = inSeason.filter((g) => g.week === wk);
  const wkPlayed = wkAll.filter(isPlayedGame);
  const wkUnplayed = wkAll.filter((g) => !isPlayedGame(g));

  const wkGames = wkPlayed
    .map((g) => ({
      home: g.homeTeam ?? "",
      away: g.awayTeam ?? "",
      homeScore: g.user1_score ?? 0,
      awayScore: g.user2_score ?? 0,
      status: g.status, // 2/3=decisive final, 4=tie (see isPlayedGame() above)
      scheduleId: g.scheduleId ?? null,
      cycle: g.cycle ?? null,
    }))
    // Final scores first by margin, just for stable ordering.
    .sort((a, b) => b.homeScore + b.awayScore - (a.homeScore + a.awayScore));

  const upcoming = await getUpcomingForWeek(wkUnplayed, season, wk, opts.scheduled ?? null);

  // Weeks 17-18: a not-yet-played game where both teams are eliminated or
  // have their seed locked has no playoff implications -- the same rule the
  // Vault's Week Central ("No playoff impact") and week-advance announcement
  // use (playoffElimination.js), so these games don't hold up the advance.
  // Forfeits keep their own line in the Scheduled section.
  if (wk === 17 || wk === 18) {
    const settled = settledTeams(inSeason);
    for (const g of upcoming) {
      g.noImpact = g.status !== "forfeit" &&
        settled.has(teamKey(g.home)) && settled.has(teamKey(g.away));
    }
  }

  return { season, week: wk, games: wkGames, upcoming };
}

// Weeks available in the latest season (for the /scores week autocomplete).
// Game holds the full season's matchups up front, so this already includes
// upcoming not-yet-played weeks — no separate lookup needed.
export async function getScoreWeeks(seasonNumber) {
  const games = await list("Game");
  if (!games.length) return { season: null, weeks: [] };
  const season =
    seasonNumber ?? Math.max(...games.map((g) => g.season_number ?? 0));
  const weeks = [
    ...new Set(
      games
        .filter((g) => g.season_number === season)
        .map((g) => g.week)
        .filter((w) => w != null)
    ),
  ].sort((a, b) => a - b);
  return { season, weeks };
}

// A signature that changes whenever game data changes — the most recent
// `updated_date` across all games. Used by the scheduler to detect new scores.
export async function getScoresSignature() {
  const games = await list("Game");
  if (!games.length) return null;
  let latest = "";
  for (const g of games) {
    const u = g.updated_date || g.created_date || "";
    if (u > latest) latest = u;
  }
  return latest || null;
}

// Stat leaders for a category. Returns top N sorted by the chosen field.
const STAT_CONFIG = {
  passing_yds: { entity: "PassingStat", field: "passTotalYds", label: "Passing Yds" },
  passing_tds: { entity: "PassingStat", field: "passTotalTDs", label: "Passing TDs" },
  passing_ints: { entity: "PassingStat", field: "passTotalInts", label: "Passing INTs" },
  rushing_yds: { entity: "RushingStat", field: "rushTotalYds", label: "Rushing Yds" },
  rushing_tds: { entity: "RushingStat", field: "rushTotalTDs", label: "Rushing TDs" },
  fumbles: { entity: "RushingStat", field: "rushTotalFum", label: "Fumbles" },
  receptions: { entity: "ReceivingStat", field: "recTotalCatches", label: "Receptions" },
  receiving_yds: { entity: "ReceivingStat", field: "recTotalYds", label: "Receiving Yds" },
  receiving_tds: { entity: "ReceivingStat", field: "recTotalTDs", label: "Receiving TDs" },
  sacks: { entity: "DefenseStat", field: "defTotalSacks", label: "Sacks" },
  def_ints: { entity: "DefenseStat", field: "defTotalInts", label: "Defensive INTs" },
  forced_fumbles: { entity: "DefenseStat", field: "defTotalForcedFum", label: "Forced Fumbles" },
};

export async function getStatLeaders(category, limit = 10, seasonNumber) {
  const cfg = STAT_CONFIG[category];
  if (!cfg) throw new Error(`Unknown stat category: ${category}`);

  const cycle = await getCurrentCycle();
  const all = await list(cfg.entity, { cycle }, { limit: 5000 });
  const rows = all.filter((r) => !r.cycle || r.cycle === cycle);
  if (!rows.length) return { ...cfg, season: null, leaders: [] };

  const season =
    seasonNumber ?? Math.max(...rows.map((r) => r.season_number ?? 0));

  const leaders = rows
    .filter((r) => r.season_number === season)
    .sort((a, b) => (b[cfg.field] ?? 0) - (a[cfg.field] ?? 0))
    .slice(0, limit);

  return { ...cfg, season, leaders };
}

// Power rankings for the most recent week present. The current PowerRanking
// schema (src/lib/powerIndex.js on the app side) denormalizes team_name,
// display_name, record, power_index, hot_cold, and narrative directly onto
// each snapshot row -- specifically so rendering never depends on a
// cross-reference lookup (its own schema description calls out that S84+
// Game rows carry placeholder usernames, making a username->team join
// unreliable). So trust the row's own fields as-is; no SeasonRecord join.
//
// "Latest week" is whichever `week` value the most-recently-created row
// carries -- rows are written in one bulk snapshot per week, so the newest
// row's week is the current batch regardless of read order.
export async function getPowerRankings() {
  const all = await list("PowerRanking", {}, { sort: "-created_date", limit: 2000 });
  if (!all.length) return { week: null, rows: [] };

  const week = all[0].week;
  const rows = all
    .filter((r) => r.week === week)
    .sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));

  return { week, rows };
}

// Trade block entries (players + picks on offer). Optional `team` filters to a
// single franchise — matches on full name, nickname, or abbreviation, case-
// insensitively (e.g. "Browns", "cleveland browns", or "CLE" all work).
export async function getTradeBlock(team) {
  const entries = await list("TradeBlock");
  let filtered = entries;

  if (team && team.trim()) {
    const q = team.toLowerCase().trim();
    filtered = entries.filter((e) => {
      const name = (e.team_name ?? "").toLowerCase();
      const abbr = (e.team_abbrName ?? "").toLowerCase();
      const nick = name.split(/\s+/).pop();
      return (
        name === q ||
        abbr === q ||
        nick === q ||
        name.includes(q) ||
        q.includes(nick)
      );
    });
  }

  // TradeBlock only stores name/position/OVR, so age and dev trait come
  // from the Player row: by player_id first, then name + team (ids are
  // re-minted on re-imports, and names aren't unique -- see
  // lookupPlayerForTrade). Non-fatal: the block still shows without them.
  try {
    const players = await getAllPlayers();
    const byId = new Map(players.map((p) => [p.id, p]));
    const byName = await getPlayersByNames(
      filtered.filter((e) => e.entry_type !== "pick" && e.player_fullName).map((e) => e.player_fullName)
    );
    filtered = filtered.map((e) => {
      if (e.entry_type === "pick") return e;
      const p = byId.get(e.player_id) || lookupPlayerForTrade(byName, e.player_fullName, e.team_name);
      return p ? { ...e, player_age: p.player_age ?? null, player_devTrait: p.player_devTrait ?? null, portraitId: p.portraitId ?? null, ea_draft_class: p.ea_draft_class ?? null, madden_roster_id: p.madden_roster_id ?? null } : e;
    });
  } catch (err) {
    console.error("[TRADEBLOCK] player lookup failed:", err.message);
  }

  return {
    team: team?.trim() || null,
    entries: filtered.sort((a, b) => (b.player_ovr ?? 0) - (a.player_ovr ?? 0)),
  };
}

// Distinct team names that currently have trade-block entries (for error help).
export async function getTradeBlockTeams() {
  const entries = await list("TradeBlock");
  return [...new Set(entries.map((e) => e.team_name).filter(Boolean))].sort();
}

// Cache the full player list briefly so autocomplete (which fires on every
// keystroke) doesn't hit the API repeatedly.
let _playerCache = { at: 0, rows: [] };
let _playerRefresh = null; // in-flight load, shared by concurrent callers
const PLAYER_TTL_MS = 300_000; // 5 minutes — refreshes happen in background

async function loadPlayers() {
  const cycle = await getCurrentCycle();
  const allRows = await list("Player", {}, { limit: 10000, reuse: true });
  // Filter to the current cycle in memory — the server-side filter can't be
  // relied on, and stale-cycle players are the exact bug we're avoiding.
  const rows = allRows.filter((p) => p.cycle === cycle);
  console.log(`[PLAYER] ${allRows.length} total -> ${rows.length} in cycle ${cycle}`);
  _playerCache = { at: Date.now(), rows };
  return rows;
}

// Kick off a refresh without blocking the caller. Multiple callers share the
// same in-flight promise so we never stack duplicate 10k-row fetches.
function refreshPlayersInBackground() {
  if (_playerRefresh) return _playerRefresh;
  _playerRefresh = loadPlayers()
    .catch((err) => {
      console.error("[PLAYER] background refresh failed:", err.message);
      return _playerCache.rows;
    })
    .finally(() => {
      _playerRefresh = null;
    });
  return _playerRefresh;
}

// Warm the cache at startup so the very first autocomplete is instant.
export async function warmPlayerCache() {
  try {
    await loadPlayers();
    console.log("🔥 Player cache warmed.");
  } catch (err) {
    console.error("[PLAYER] warm failed:", err.message);
  }
}

// Cached player list. Never blocks on a refresh if we already have rows —
// Discord gives autocomplete only 3 seconds, and a cold fetch blows past it.
async function getAllPlayers() {
  const fresh = Date.now() - _playerCache.at < PLAYER_TTL_MS;
  if (_playerCache.rows.length) {
    // Stale but usable: hand back what we have and refresh behind the scenes.
    if (!fresh) refreshPlayersInBackground();
    return _playerCache.rows;
  }
  // Nothing cached at all — we have to wait for the first load.
  return refreshPlayersInBackground();
}

// Suggestions for autocomplete. Returns up to `limit` players ranked by how
// well they match the partial query, each as { name, value } where value is a
// stable, unambiguous identifier (the Base44 record id when available).
export async function suggestPlayers(partial, limit = 25) {
  const all = await getAllPlayers();
  const q = (partial ?? "").trim().toLowerCase();

  const scored = all
    .map((p) => {
      const n = (p.player_fullName ?? "").toLowerCase();
      const words = n.split(/\s+/);
      let tier = 0;
      if (!q) tier = 1; // empty query -> show top players
      else if (n === q) tier = 4;
      else if (n.startsWith(q)) tier = 3;
      else if (words.some((w) => w.startsWith(q))) tier = 2;
      else if (n.includes(q)) tier = 1;
      return { p, tier };
    })
    .filter((x) => x.tier > 0)
    .sort(
      (a, b) => b.tier - a.tier || (b.p.player_ovr ?? 0) - (a.p.player_ovr ?? 0)
    )
    .slice(0, limit);

  return scored
    .map(({ p }) => {
      const team = p.team_abbrName ? ` · ${p.team_abbrName}` : "";
      const label =
        `${p.player_fullName} (${p.player_position ?? "?"} · ${p.player_ovr ?? "?"} OVR${team})`.slice(
          0,
          100 // Discord caps choice names at 100 chars
        );
      // Discord rejects the ENTIRE response if any single choice is malformed:
      // name and value must both be non-empty strings under 100 characters.
      const value = String(p.id || p.player_fullName || "").slice(0, 100);
      const name = String(label || "").trim();
      if (!name || !value) return null;
      return { name, value };
    })
    .filter(Boolean);
}

// Fetch a single player by Base44 record id (what autocomplete sends).
export async function getPlayerById(id) {
  const all = await getAllPlayers();
  return all.find((p) => p.id === id) ?? null;
}

// Look up players by (partial) name. Returns a ranked list of matches plus a
// flag for whether the result is unambiguous (a single clear player) so the
// caller can either show the card directly or present a chooser.
export async function getPlayer(name) {
  const all = await getAllPlayers();
  if (!all.length) return { matches: [], unambiguous: false };

  const q = name.trim().toLowerCase();

  // Rank each player: exact full-name match > starts-with > word match >
  // substring. Within a tier, prefer higher OVR.
  const scored = all
    .map((p) => {
      const n = (p.player_fullName ?? "").toLowerCase();
      const words = n.split(/\s+/);
      let tier = 0;
      if (n === q) tier = 4;
      else if (n.startsWith(q)) tier = 3;
      else if (words.includes(q)) tier = 2; // exact word (e.g. last name)
      else if (n.includes(q)) tier = 1;
      return { p, tier };
    })
    .filter((x) => x.tier > 0)
    .sort(
      (a, b) => b.tier - a.tier || (b.p.player_ovr ?? 0) - (a.p.player_ovr ?? 0)
    );

  const matches = scored.map((x) => x.p);

  // Unambiguous only when there's exactly one match, or the top match is an
  // exact full-name hit that nothing else ties.
  const exact = scored.filter((x) => x.tier === 4);
  const unambiguous =
    matches.length === 1 || exact.length === 1;

  return { matches, unambiguous };
}

// Look up a Roster row for a player (gives team name + abbreviation for the
// helmet/header) — falls back gracefully if the player isn't rostered.
export async function getRosterFor(playerFullName) {
  try {
    const cycle = await getCurrentCycle();
    const rows = await listMatching(
      "Roster",
      { cycle, player_fullName: playerFullName },
      (r) =>
        (!r.cycle || r.cycle === cycle) &&
        nameMatches(r.player_fullName, playerFullName)
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

// --- player stat views (used by the /player dropdown) --------------------

// Short-lived cache so flipping between dropdown views doesn't refetch.
const _statCache = new Map(); // key -> { at, data }
const STAT_TTL_MS = 120_000;

function cachedStats(key) {
  const hit = _statCache.get(key);
  if (hit && Date.now() - hit.at < STAT_TTL_MS) return hit.data;
  return null;
}
function putStats(key, data) {
  _statCache.set(key, { at: Date.now(), data });
  return data;
}

// Per-week stat lines for a player in the current cycle, newest week first.
// Returns { season, weeks: [...] } for the latest season that has data.
export async function getPlayerWeeklyStats(playerFullName) {
  const cycle = await getCurrentCycle();
  const key = `weekly:${cycle}:${playerFullName}`;
  const hit = cachedStats(key);
  if (hit) return hit;

  const rows = await listMatching(
    "WeeklyStats",
    { cycle, player_full_name: playerFullName },
    (r) =>
      (!r.cycle || r.cycle === cycle) &&
      nameMatches(r.player_full_name, playerFullName),
    { limit: 500, broadLimit: 10000 }
  );

  if (!rows.length) return putStats(key, { season: null, weeks: [] });

  const season = Math.max(...rows.map((r) => r.season_index ?? 0));
  const weeks = rows
    .filter((r) => (r.season_index ?? 0) === season)
    .sort((a, b) => (b.week_index ?? 0) - (a.week_index ?? 0));

  return putStats(key, { season, weeks });
}

// Season totals for a player, merged across the four stat entities.
// Returns [{ season, gamesPlayed, passing, rushing, receiving, defense }, ...]
// sorted newest season first.
export async function getPlayerSeasonStats(playerFullName) {
  const cycle = await getCurrentCycle();
  const key = `season:${cycle}:${playerFullName}`;
  const hit = cachedStats(key);
  if (hit) return hit;

  const entities = [
    ["passing", "PassingStat"],
    ["rushing", "RushingStat"],
    ["receiving", "ReceivingStat"],
    ["defense", "DefenseStat"],
  ];

  const bySeason = new Map();

  for (const [bucket, entity] of entities) {
    let rows = [];
    try {
      rows = await listMatching(
        entity,
        { cycle, player_fullName: playerFullName },
        (r) =>
          (!r.cycle || r.cycle === cycle) &&
          nameMatches(r.player_fullName, playerFullName),
        { limit: 200, broadLimit: 8000 }
      );
    } catch (err) {
      console.error(`[STATS] ${entity} read failed:`, err.message);
    }
    for (const r of rows) {
      const s = r.season_number ?? 0;
      if (!bySeason.has(s)) bySeason.set(s, { season: s, gamesPlayed: 0 });
      const slot = bySeason.get(s);
      slot[bucket] = r;
      slot.gamesPlayed = Math.max(slot.gamesPlayed, r.gamesPlayed ?? 0);
    }
  }

  const out = [...bySeason.values()].sort((a, b) => b.season - a.season);
  return putStats(key, out);
}

// Recent trade submissions, newest first.
export async function getTrades(status, limit = 10) {
  const filter = status ? { status } : {};
  const trades = await list("TradeSubmission", filter, {
    sort: "-created_date",
    limit,
  });
  return trades;
}

// --- league members, teams, rivalries (for /team /myteam /rivalry) -------

// Optional: if src/lib/tradeValueEngine.js from the app repo is copied into
// the bot folder, /compare shows real trade values. Absent, it degrades.
let _calcPlayerValue = null;
try {
  const mod = await import("./tradeValueEngine.js");
  _calcPlayerValue = mod.calcPlayerValue ?? null;
  if (_calcPlayerValue) console.log("💰 Trade value engine loaded.");
} catch {
  console.log("ℹ️  tradeValueEngine.js not found — /compare will omit trade value.");
}

export function playerTradeValue(player) {
  if (!_calcPlayerValue || !player) return null;
  try {
    return _calcPlayerValue(player);
  } catch {
    return null;
  }
}

// League members, cached — small table, read often. This is the canonical
// LeagueMember cache; fantasyStore.js's getLeagueMembers() delegates here
// instead of keeping its own separate cache, since membership changes on the
// order of days, not minutes.
let _memberCache = { at: 0, rows: [] };
const MEMBER_TTL_MS = 600_000;

export async function getLeagueMembers() {
  if (Date.now() - _memberCache.at < MEMBER_TTL_MS && _memberCache.rows.length) {
    return _memberCache.rows;
  }
  const rows = await list("LeagueMember", {}, { limit: 500, reuse: true });
  _memberCache = { at: Date.now(), rows };
  return rows;
}

// Map a Discord user to their LeagueMember via LeagueMember.discord_user_id.
export async function getMemberByDiscordId(discordUserId) {
  if (!discordUserId) return null;
  const members = await getLeagueMembers();
  return members.find((m) => String(m.discord_user_id ?? "") === String(discordUserId)) ?? null;
}

// Some LeagueMember.username values are email addresses (from account
// linking). Emails are private — they must never be shown in Discord or
// used as searchable text.
function looksLikeEmail(s) {
  return /\S+@\S+\.\S+/.test(String(s ?? ""));
}

// The safe, human-readable name for a member. Falls back through the
// non-email options and finally to their team, never exposing an email.
export function memberDisplayName(m) {
  if (!m) return "Unknown member";
  const candidates = [
    m.discord_username,
    m.avatar_name,
    m.username,
    ...(Array.isArray(m.aliases) ? m.aliases : []),
  ];
  for (const c of candidates) {
    if (c && !looksLikeEmail(c)) return String(c);
  }
  return m.team_name ? `${m.team_name} owner` : "Unnamed member";
}

// Look up a member by record id, falling back to a username match so older
// interactions (which sent usernames) keep working.
export async function getMemberByIdOrUsername(input) {
  if (!input) return null;
  const members = await getLeagueMembers();
  const key = String(input).toLowerCase();
  return (
    members.find((m) => String(m.id ?? "").toLowerCase() === key) ??
    members.find((m) => String(m.username ?? "").toLowerCase() === key) ??
    null
  );
}

// Autocomplete over league members. Matches and displays only non-email
// names; the option value is the record id, so no email is ever sent to
// Discord in either the label or the payload.
export async function suggestMembers(partial, limit = 25) {
  const members = await getLeagueMembers();
  const q = (partial ?? "").trim().toLowerCase();

  const scored = members
    .map((m) => {
      const display = memberDisplayName(m);
      const n = display.toLowerCase();
      // Search the display name and any non-email aliases only.
      const searchable = [n, ...(Array.isArray(m.aliases) ? m.aliases : [])
        .filter((a) => a && !looksLikeEmail(a))
        .map((a) => String(a).toLowerCase())];
      let tier = 0;
      if (!q) tier = 1;
      else if (searchable.some((t) => t === q)) tier = 3;
      else if (searchable.some((t) => t.startsWith(q))) tier = 2;
      else if (searchable.some((t) => t.includes(q))) tier = 1;
      return { m, display, tier };
    })
    .filter((x) => x.tier > 0 && x.display)
    .sort((a, b) => b.tier - a.tier || a.display.localeCompare(b.display))
    .slice(0, limit);

  return scored.map(({ m, display }) => {
    const team = m.team_name ? ` · ${m.team_name}` : "";
    return {
      name: String(`${display}${team}`).slice(0, 100),
      value: String(m.id ?? m.username ?? display).slice(0, 100),
    };
  });
}

// Loose team matching: full name, nickname, or abbreviation.
function teamMatches(candidate, query) {
  if (!candidate || !query) return false;
  const c = String(candidate).toLowerCase().trim();
  const q = String(query).toLowerCase().trim();
  if (c === q) return true;
  const nick = c.split(/\s+/).pop();
  return nick === q || c.includes(q) || q.includes(nick);
}

// A team's latest finished games this season, newest first, from its own side.
export function recentResults(games, teamName, limit = 5) {
  const mine = games.filter((g) => teamMatches(g.homeTeam, teamName) || teamMatches(g.awayTeam, teamName));
  const season = Math.max(...mine.map((g) => g.season_number ?? 0));
  return mine
    .filter((g) => g.season_number === season && isPlayedGame(g))
    .sort((a, b) => (b.week ?? 0) - (a.week ?? 0))
    .slice(0, limit)
    .map((g) => {
      const home = teamMatches(g.homeTeam, teamName);
      const us = (home ? g.user1_score : g.user2_score) ?? 0;
      const them = (home ? g.user2_score : g.user1_score) ?? 0;
      const opponent = String((home ? g.awayTeam : g.homeTeam) ?? "").split(/\s+/).pop();
      return { week: g.week, home, opponent, us, them, result: us > them ? "W" : us < them ? "L" : "T" };
    });
}

// Everything the /team card needs, assembled in one pass.
export async function getTeamOverview(teamQuery) {
  const cycle = await getCurrentCycle();

  // Resolve the query to a canonical team name via TeamMap.
  let teams = [];
  try {
    teams = await list("TeamMap", {}, { limit: 200 });
  } catch {
    /* fall through to roster-derived names */
  }
  let mapped = teams.find(
    (t) => teamMatches(t.team_name, teamQuery) || teamMatches(t.team_abbrName, teamQuery)
  );

  const allRoster = await list("Roster", {}, { limit: 10000 });
  const inCycle = allRoster.filter((r) => !r.cycle || r.cycle === cycle);

  const teamName = mapped?.team_name ?? null;
  const roster = inCycle.filter((r) =>
    teamMatches(r.team_name, teamName ?? teamQuery)
  );

  if (!roster.length && !mapped) {
    // Give the caller the list of valid names for a helpful error.
    const names = [...new Set(inCycle.map((r) => r.team_name).filter(Boolean))].sort();
    return { found: false, query: teamQuery, teams: names };
  }

  const resolvedName = teamName ?? roster[0]?.team_name ?? teamQuery;
  const abbr = mapped?.team_abbrName ?? roster[0]?.team_abbrName ?? "";

  // Join roster -> Player for ratings.
  const players = await getAllPlayers();
  const byName = new Map();
  for (const p of players) {
    if (p.player_fullName) byName.set(p.player_fullName.toLowerCase(), p);
  }
  const enriched = roster
    .map((r) => {
      const p = byName.get(String(r.player_fullName ?? "").toLowerCase());
      return {
        player_fullName: r.player_fullName,
        player_position: p?.player_position ?? r.player_position,
        player_ovr: p?.player_ovr ?? null,
        player: p ?? null,
      };
    })
    .sort((a, b) => (b.player_ovr ?? 0) - (a.player_ovr ?? 0));

  // Owner: prefer the roster's owner_username, else LeagueMember by team.
  // owner_username can be an email, so always resolve a safe display name
  // and never return the raw value.
  let ownerMember = null;
  let owner = null;
  try {
    const members = await getLeagueMembers();
    const rawOwner = roster.find((r) => r.owner_username)?.owner_username ?? null;
    if (rawOwner) {
      ownerMember =
        members.find(
          (m) => String(m.username ?? "").toLowerCase() === String(rawOwner).toLowerCase()
        ) ?? null;
    }
    if (!ownerMember) {
      ownerMember = members.find((m) => teamMatches(m.team_name, resolvedName)) ?? null;
    }
    if (ownerMember) {
      owner = memberDisplayName(ownerMember);
    } else if (rawOwner && !looksLikeEmail(rawOwner)) {
      // No member record, but the raw value is safe to show.
      owner = rawOwner;
    }
  } catch {
    /* owner is optional */
  }

  // Record from standings (already derived from TeamStat + TeamMap).
  let record = null;
  try {
    const { season, rows } = await getStandings();
    const row = rows.find((r) => teamMatches(r.team_name, resolvedName));
    if (row) record = { ...row, season };
  } catch {
    /* record is optional */
  }

  // Last five results, newest first.
  let recent = [];
  try {
    recent = recentResults(await list("Game"), resolvedName);
  } catch {
    /* optional */
  }

  // Latest published power ranking.
  let power = null;
  try {
    const row = (await getPowerRankings()).rows.find((r) => teamMatches(r.team_name, resolvedName));
    if (row) power = { rank: row.rank };
  } catch {
    /* optional */
  }

  // Trade block entries for this team.
  let block = [];
  try {
    const entries = await list("TradeBlock", {}, { limit: 5000 });
    block = entries.filter((e) => teamMatches(e.team_name, resolvedName));
  } catch {
    /* optional */
  }

  // Cap picture from CycleData, keyed by team abbreviation.
  let cap = null;
  try {
    const cd = await list("CycleData", {}, { limit: 200 });
    cap =
      cd.find(
        (c) => (!c.cycle || c.cycle === cycle) && teamMatches(c.team_abbr, abbr)
      ) ?? null;
  } catch {
    /* optional */
  }

  return {
    found: true,
    teamName: resolvedName,
    abbr,
    owner,
    record,
    roster: enriched,
    recent,
    power,
    block,
    cap,
    cycle,
  };
}

// Every name a member is known by, lowercased. Rivalry and Game rows store
// gamertags ("quacks", "chaosrevolver") while LeagueMember.username is often
// an email, so identity matching has to consider all of these.
export function memberIdentities(m) {
  if (!m) return [];
  const raw = [
    m.username,
    m.discord_username,
    m.avatar_name,
    ...(Array.isArray(m.aliases) ? m.aliases : []),
  ];
  return [
    ...new Set(
      raw
        .filter(Boolean)
        .map((x) => String(x).trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
}

// Resolve a member object from an id, a username, or any known alias.
async function resolveMember(input) {
  if (!input) return null;
  if (typeof input === "object") return input;
  const key = String(input).trim().toLowerCase();
  const members = await getLeagueMembers();
  return (
    members.find((m) => String(m.id ?? "").toLowerCase() === key) ??
    members.find((m) => memberIdentities(m).includes(key)) ??
    null
  );
}

// Head-to-head between two league members. Accepts member objects, record
// ids, usernames, or aliases. Uses the pre-computed Rivalry record when
// present, otherwise tallies the Game entity directly.
export async function getRivalry(input1, input2) {
  const m1 = await resolveMember(input1);
  const m2 = await resolveMember(input2);

  // Fall back to the raw strings if a member record is missing.
  const ids1 = m1 ? memberIdentities(m1) : [String(input1 ?? "").trim().toLowerCase()];
  const ids2 = m2 ? memberIdentities(m2) : [String(input2 ?? "").trim().toLowerCase()];
  if (!ids1.length || !ids2.length) return null;

  const display1 = m1 ? memberDisplayName(m1) : String(input1);
  const display2 = m2 ? memberDisplayName(m2) : String(input2);

  const isA = (v) => ids1.includes(String(v ?? "").trim().toLowerCase());
  const isB = (v) => ids2.includes(String(v ?? "").trim().toLowerCase());

  console.log(
    `[RIVALRY] matching ${display1} [${ids1.join("|")}] vs ${display2} [${ids2.join("|")}]`
  );

  // 1) Pre-computed record.
  try {
    const rows = await list("Rivalry", {}, { limit: 5000 });
    const hit = rows.find(
      (r) =>
        (isA(r.user1_username) && isB(r.user2_username)) ||
        (isB(r.user1_username) && isA(r.user2_username))
    );
    if (hit && ((hit.user1_wins ?? 0) || (hit.user2_wins ?? 0) || (hit.ties ?? 0))) {
      // Rivalry rows store the pair alphabetically — orient to our arguments.
      const flipped = isB(hit.user1_username);
      console.log(`[RIVALRY] matched Rivalry row ${hit.id}`);
      return {
        source: "rivalry",
        user1: display1,
        user2: display2,
        display1,
        display2,
        user1_wins: flipped ? hit.user2_wins ?? 0 : hit.user1_wins ?? 0,
        user2_wins: flipped ? hit.user1_wins ?? 0 : hit.user2_wins ?? 0,
        ties: hit.ties ?? 0,
        games: [],
      };
    }
  } catch (err) {
    console.error("[RIVALRY] Rivalry read failed:", err.message);
  }

  // 2) Live tally from Game rows.
  const games = await list("Game", {}, { limit: 20000 });
  const meetings = games.filter(
    (g) =>
      (isA(g.user1_username) && isB(g.user2_username)) ||
      (isB(g.user1_username) && isA(g.user2_username))
  );
  console.log(`[RIVALRY] live tally found ${meetings.length} meetings`);

  let w1 = 0;
  let w2 = 0;
  let ties = 0;
  for (const g of meetings) {
    const aIsUser1 = isA(g.user1_username);
    const aScore = aIsUser1 ? g.user1_score ?? 0 : g.user2_score ?? 0;
    const bScore = aIsUser1 ? g.user2_score ?? 0 : g.user1_score ?? 0;
    if (aScore > bScore) w1++;
    else if (bScore > aScore) w2++;
    else ties++;
  }

  const recent = [...meetings]
    .sort(
      (x, y) =>
        (y.season_number ?? 0) - (x.season_number ?? 0) || (y.week ?? 0) - (x.week ?? 0)
    )
    .slice(0, 5)
    .map((g) => {
      const aIsUser1 = isA(g.user1_username);
      return {
        season: g.season_number,
        week: g.week,
        aScore: aIsUser1 ? g.user1_score ?? 0 : g.user2_score ?? 0,
        bScore: aIsUser1 ? g.user2_score ?? 0 : g.user1_score ?? 0,
      };
    });

  return {
    source: "games",
    user1: display1,
    user2: display2,
    display1,
    display2,
    user1_wins: w1,
    user2_wins: w2,
    ties,
    games: recent,
  };
}

// Distinct team names in the current cycle (for the trade builder + /team).
export async function getCycleTeams() {
  const cycle = await getCurrentCycle();
  const roster = await list("Roster", {}, { limit: 10000 });
  const names = roster
    .filter((r) => !r.cycle || r.cycle === cycle)
    .map((r) => r.team_name)
    .filter(Boolean);
  return [...new Set(names)].sort();
}

// A team's players in the current cycle, joined to Player for position/OVR
// and sorted by OVR. Shared by /submit_trade so it can't drift from /team.
// Returns [{ name, position, ovr }].
//
// Joins on madden_roster_id (the rosterId from the Madden export JSON, folded
// onto both Roster and Player at import time -- the same id weekly stats are
// already matched on), not player_fullName: names are not unique. The app's
// own trade tool (src/lib/playerLookup.js) carries a comment documenting the
// real incident this caused there -- M27 has two "Justin Jefferson" rows (a
// Vikings WR and a Raiders MIKE), and a plain name->Player map picked
// whichever row loaded first, attaching the wrong OVR/position (and once,
// the wrong player's trade value) regardless of which team the name actually
// belonged to. getAllPlayers() returns every player in the cycle, not just
// this team's, so the same collision is reachable here. Falls back to a
// team-scoped name match only for the rare Roster row with no roster id.
export async function getTeamRosterPlayers(teamName) {
  const cycle = await getCurrentCycle();
  const roster = await list("Roster", {}, { limit: 10000 });

  const mine = roster.filter(
    (r) => (!r.cycle || r.cycle === cycle) && teamMatches(r.team_name, teamName)
  );
  if (!mine.length) return [];

  // getAllPlayers is already cycle-filtered and cached.
  const players = await getAllPlayers();
  const byRosterId = new Map();
  const byNameOnTeam = new Map();
  for (const p of players) {
    if (p.madden_roster_id != null) byRosterId.set(p.madden_roster_id, p);
    if (p.player_fullName && teamMatches(p.team_name, teamName)) {
      byNameOnTeam.set(p.player_fullName.toLowerCase(), p);
    }
  }

  return mine
    .map((r) => {
      const p =
        (r.madden_roster_id != null && byRosterId.get(r.madden_roster_id)) ||
        byNameOnTeam.get(String(r.player_fullName ?? "").toLowerCase());
      return {
        name: r.player_fullName,
        position: p?.player_position || r.player_position || "?",
        ovr: p?.player_ovr ?? 0,
      };
    })
    .filter((x) => x.name)
    .sort((a, b) => b.ovr - a.ovr);
}

// --- writes (trade voting) ----------------------------------------------

// Update one entity record. Base44's REST shape for writes isn't documented
// here, so try the likely verbs in order and remember which one worked.
let _writeVerb = null;

export async function updateEntity(entity, id, data) {
  try {
    return await sendUpdate(entity, id, data);
  } finally {
    changes.forget(entity);
  }
}

async function sendUpdate(entity, id, data) {
  const url = `${SERVER}/api/apps/${APP_ID}/entities/${entity}/${id}`;
  const verbs = _writeVerb ? [_writeVerb] : ["PUT", "PATCH", "POST"];

  await pace();
  let lastErr = null;
  for (const method of verbs) {
    try {
      const doFetch = () => fetch(url, {
        method,
        headers: authHeaders(),
        body: JSON.stringify(data),
      });
      let res = await doFetch();
      if ((res.status === 401 || res.status === 403) &&
          (process.env.BOT_EMAIL || process.env.BASE44_TOKEN)) {
        await botLogin();
        res = await doFetch();
      }
      // A single bounded retry on a rate limit, same as list()'s read path --
      // this write path had none, so a 429 skipped straight to "wrong verb,
      // try the next one" / failure instead of waiting Base44's suggested gap.
      if (res.status === 429) {
        const body = await res.text().catch(() => "");
        const waitMs = recordRetryAfter(body);
        console.warn(`[WRITE] 429 updating ${entity}/${id}, retrying in ${waitMs}ms`);
        await sleep(waitMs);
        res = await doFetch();
      }
      if (res.ok) {
        if (!_writeVerb) {
          _writeVerb = method;
          console.log(`[WRITE] ${entity} updates use ${method}.`);
        }
        return await res.json().catch(() => ({}));
      }
      const body = await res.text().catch(() => "");
      lastErr = new Error(`HTTP ${res.status} ${body.slice(0, 200)}`);
      // 405/404 means wrong verb — try the next one.
      if (![404, 405].includes(res.status)) break;
    } catch (err) {
      lastErr = err;
    }
  }
  console.error(`[WRITE] ${entity}/${id} update failed:`, lastErr?.message);
  throw new Error(`Could not save to the Vault: ${lastErr?.message ?? "unknown error"}`);
}

// Create a new entity record. Same collection endpoint as list(), POST verb.
export async function createEntity(entity, data) {
  try {
    return await sendCreate(entity, data);
  } finally {
    changes.forget(entity);
  }
}

async function sendCreate(entity, data) {
  const url = `${SERVER}/api/apps/${APP_ID}/entities/${entity}`;
  const doFetch = () =>
    fetch(url, { method: "POST", headers: authHeaders(), body: JSON.stringify(data) });

  let res;
  try {
    await pace();
    res = await doFetch();
    if ((res.status === 401 || res.status === 403) &&
        (process.env.BOT_EMAIL || process.env.BASE44_TOKEN)) {
      await botLogin();
      res = await doFetch();
    }
    // A single bounded retry on a rate limit, same as list()'s read path --
    // this one had none at all, so a 429 on, say, a suspension write-back
    // failed outright instead of waiting the few seconds Base44 itself asked
    // for.
    if (res.status === 429) {
      const body = await res.text().catch(() => "");
      const waitMs = recordRetryAfter(body);
      console.warn(`[WRITE] 429 creating ${entity}, retrying in ${waitMs}ms`);
      await sleep(waitMs);
      res = await doFetch();
    }
  } catch (err) {
    console.error(`[WRITE] ${entity} create failed:`, err.message);
    throw new Error(`Could not save to the Vault: ${err.message}`);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.error(`[WRITE] ${entity} create failed: HTTP ${res.status} ${body.slice(0, 200)}`);
    throw new Error(`Could not save to the Vault: HTTP ${res.status}`);
  }
  return res.json().catch(() => ({}));
}

// Invoke a Base44 backend function by name. Same auth/retry shape as
// updateEntity/createEntity — POST verb, retry once on 401/403 after a
// re-login, and once on 429 after Base44's own suggested wait.
//
// A non-2xx response is NOT automatically an infrastructure failure: these
// functions (placeBetOnLine, settleVegasLine, castTradeVote, ...) use plain
// REST status codes for legitimate, structured business-logic answers --
// placeBetOnLine returns 409 + {error: "Betting has closed for this line"}
// for a cutoff that's already passed, 409 for "you already have this exact
// bet", 404 for "no wallet found", etc. Confirmed live: a user's /bet place
// kept failing with the generic "Couldn't reach the Vault" message on every
// retry (never changing, because the real cause -- the line's cutoff_at had
// passed hours earlier -- doesn't change on retry either); this function was
// throwing on ANY !res.ok, discarding that specific, correct, already-
// user-facing error message from the body and replacing it with a useless
// generic one. Only throw when the body isn't actually a parseable
// {error: string} -- a real infra/5xx failure, not a structured rejection.
const FUNCTION_WRITES = {
  placeBetOnLine: ["VegasLine", "VegasBet", "VegasWallet"],
  settleVegasLine: ["VegasLine", "VegasBet", "VegasWallet"],
  processApprovedTrade: ["TradeSubmission"],
};

export async function invokeFunction(name, data = {}) {
  try {
    return await sendInvoke(name, data);
  } finally {
    for (const entity of FUNCTION_WRITES[name] || []) changes.forget(entity);
  }
}

// Draft prospects as members see them: the Vault applies each class's scouting
// gate and masks the ratings. Read again only when a prospect or a gate changes.
export async function getScoutBoard() {
  const gates = await list("ScoutingGate", {}, { limit: 500 });
  return changes.read("DraftProspect", JSON.stringify(["scoutBoard", gates]), async () => {
    const res = await invokeFunction("scoutBoard");
    if (!Array.isArray(res?.rows)) throw new Error(res?.error || "Unexpected scouting response");
    return res.rows;
  });
}

async function sendInvoke(name, data) {
  const url = `${SERVER}/api/apps/${APP_ID}/functions/${name}`;
  const doFetch = () =>
    fetch(url, { method: "POST", headers: authHeaders(), body: JSON.stringify(data) });

  let res;
  try {
    await pace();
    res = await doFetch();
    if ((res.status === 401 || res.status === 403) &&
        (process.env.BOT_EMAIL || process.env.BASE44_TOKEN)) {
      await botLogin();
      res = await doFetch();
    }
    if (res.status === 429) {
      const body = await res.text().catch(() => "");
      const waitMs = recordRetryAfter(body);
      console.warn(`[FUNC] 429 invoking ${name}, retrying in ${waitMs}ms`);
      await sleep(waitMs);
      res = await doFetch();
    }
  } catch (err) {
    console.error(`[FUNC] ${name} invoke failed:`, err.message);
    throw new Error(`Could not reach the Vault: ${err.message}`);
  }

  const body = await res.json().catch(() => null);
  if (!res.ok) {
    if (body && typeof body.error === "string") {
      // A legitimate structured rejection -- hand it back to the caller
      // (which already checks result?.error) instead of throwing it away.
      console.warn(`[FUNC] ${name} rejected: HTTP ${res.status} ${body.error}`);
      return body;
    }
    console.error(`[FUNC] ${name} failed: HTTP ${res.status}`, body);
    throw new Error(`${name} failed: HTTP ${res.status}`);
  }
  return body ?? {};
}

// Each team's against-the-spread record, computed by the same getAtsRecords
// Base44 function the Vault app's Vegas page calls — shared rather than
// duplicated so the two surfaces can never disagree on a team's record.
// Cached: this is called on every line post/repost/movement tick, and the
// underlying record only changes when a line settles (at most a handful of
// times a week), not every poll.
//
// Pass { allTime: true } for every settled line ever, regardless of season
// (season_number is then ignored). Omit seasonNumber with allTime false/
// unset to fall back to the function's own AppConfig-current-season default.
const ATS_CACHE_MS = 10 * 60 * 1000;
export async function getTeamAtsRecords(seasonNumber, { allTime = false } = {}) {
  const body = await pollCached(
    `vegas-ats:${allTime ? "all-time" : seasonNumber ?? "current"}`,
    ATS_CACHE_MS,
    () => invokeFunction(
      "getAtsRecords",
      allTime ? { all_time: true } : seasonNumber != null ? { season_number: seasonNumber } : {}
    )
  );
  return body?.records || {};
}

// Trades awaiting committee review.
export async function getPendingTrades() {
  const rows = await list("TradeSubmission", {}, { sort: "-created_date", limit: 200 });
  return rows.filter((t) => (t.status ?? "pending") === "pending");
}

export async function getTradeById(id) {
  const rows = await list("TradeSubmission", {}, { limit: 500 });
  return rows.find((t) => t.id === id) ?? null;
}

// Committee members who can vote, keyed for Discord lookups.
export async function getCommitteeMembers() {
  const members = await getLeagueMembers();
  return members.filter((m) => m.is_committee);
}

// Team-qualified key, same scheme as the app's own trade tool
// (src/lib/playerLookup.js) uses to resolve a name to the right Player row.
const teamNick = (team) => {
  const parts = String(team ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
};
export const teamQualifiedKey = (name, team) =>
  `${String(name ?? "").trim().toLowerCase()}|team:${teamNick(team)}`;

// Look up players by name for enriching a trade message (current cycle).
// Indexed both by bare lowercased name (fallback) and by name+team: names
// are not unique -- the app's own trade tool carries a comment documenting
// the real incident this caused there (M27 has two "Justin Jefferson" rows,
// a Vikings WR and a Raiders MIKE; a bare-name map picked whichever one
// loaded last, attaching the wrong OVR/position/contract to the trade
// regardless of which team the traded player actually belonged to). Use
// lookupPlayerForTrade() below to read this map with team context.
export async function getPlayersByNames(names = []) {
  if (!names.length) return new Map();
  const players = await getAllPlayers();
  const wanted = new Set(names.map((n) => String(n).trim().toLowerCase()));
  const out = new Map();
  for (const p of players) {
    const key = String(p.player_fullName ?? "").toLowerCase();
    if (!wanted.has(key)) continue;
    out.set(key, p);
    if (p.team_name) out.set(teamQualifiedKey(p.player_fullName, p.team_name), p);
  }
  return out;
}

// Read a getPlayersByNames() map with team context, same resolution order as
// the app's trade tool: team-qualified key first, bare name as a fallback
// (e.g. a player traded away since the map was built, or FA).
export function lookupPlayerForTrade(map, name, team) {
  if (!map || !name) return null;
  return map.get(teamQualifiedKey(name, team)) || map.get(String(name).trim().toLowerCase()) || null;
}

// All trade submissions, newest first (used by the approval announcer).
export async function getAllTrades(limit = 300, { reuse = false } = {}) {
  return list("TradeSubmission", {}, { sort: "-created_date", limit, reuse });
}

// Find a member by any identity they're known by (username, discord name,
// avatar name, alias). Returns null when nothing matches — callers should
// then omit the name rather than fall back to the raw value, which may be a
// real name or an email.
export async function findMemberByIdentity(name) {
  if (!name) return null;
  const key = String(name).trim().toLowerCase();
  if (!key) return null;
  const members = await getLeagueMembers();
  return members.find((m) => memberIdentities(m).includes(key)) ?? null;
}

// The member who owns a team, matched loosely on full name, nickname, or
// abbreviation ("49ers", "San Francisco 49ers", and "SF" all resolve).
export async function findMemberByTeam(teamName) {
  if (!teamName) return null;
  const members = await getLeagueMembers();
  return members.find((m) => m.team_name && teamMatches(m.team_name, teamName)) ?? null;
}

// --- /teamstats -------------------------------------------------------------
//
// Teams ranked on a season stat from TeamStat (a team-level /leaders).
//
// TeamStat holds one row per team per game. Most fields are that game's own
// numbers (yards, TDs, sacks, 3rd downs...) and are summed here. A few are
// running season figures -- total_wins/losses/ties, seed, off/def_pts_per_game
// -- and those reflect the moment the row was IMPORTED, not its week:
// confirmed live, a week-1 row re-imported during week 15 carries the
// week-14 record. So the current record comes from the row with the most
// games played, never the highest week_index.
//
// Madden re-issues team_ids on every franchise re-export, so one team's
// season can be split across several ids, sometimes with the same week under
// two of them. Rows are grouped by the TeamMap NAME and deduped to one row
// per week (latest import wins) -- the same rule the site's
// src/lib/teamStatIdentity.js uses.

const TEAMSTAT_SUM_FIELDS = [
  "off_pass_yds", "off_rush_yds", "off_pass_tds", "off_rush_tds", "off_1st_downs",
  "off_sacks", "off_3rd_down_att", "off_3rd_down_conv", "off_4th_down_att",
  "off_4th_down_conv", "off_red_zones", "off_red_zone_tds", "off_red_zone_fgs", "off_2pt_att",
  "off_2pt_conv", "off_fum_lost", "off_ints_lost",
  "def_pass_yds", "def_rush_yds", "def_sacks", "def_ints_rec", "def_forced_fum",
  "def_fum_rec", "def_red_zones", "def_red_zone_tds", "def_red_zone_fgs",
  "to_giveaways", "to_takeaways", "penalties", "penalty_yds",
];

function gamesPlayed(r) {
  return (r.total_wins ?? 0) + (r.total_losses ?? 0) + (r.total_ties ?? 0);
}

function newerImport(a, b) {
  const ca = a?.created_date || "";
  const cb = b?.created_date || "";
  if (ca !== cb) return ca > cb;
  return (a?.stat_id ?? 0) > (b?.stat_id ?? 0);
}

function pct(made, att) {
  return att > 0 ? (made / att) * 100 : null;
}

function summarizeTeamRows(rows) {
  const sums = Object.fromEntries(TEAMSTAT_SUM_FIELDS.map((f) => [f, 0]));
  for (const r of rows) {
    for (const f of TEAMSTAT_SUM_FIELDS) sums[f] += Number(r[f]) || 0;
  }
  // Record/seed/points-per-game: the row with the most games behind it.
  const latest = rows.reduce((best, r) => {
    if (!best) return r;
    const g = gamesPlayed(r), gb = gamesPlayed(best);
    if (g !== gb) return g > gb ? r : best;
    return newerImport(r, best) ? r : best;
  }, null);

  const n = rows.length; // games we actually have per-game rows for
  const per = (v) => (n ? v / n : null);
  return {
    games: n,
    wins: latest?.total_wins ?? 0,
    losses: latest?.total_losses ?? 0,
    ties: latest?.total_ties ?? 0,
    seed: latest?.seed ?? null,
    sums,
    ppg: latest?.off_pts_per_game ?? null,
    papg: latest?.def_pts_per_game ?? null,
    ypg: per(sums.off_pass_yds + sums.off_rush_yds),
    passYpg: per(sums.off_pass_yds),
    rushYpg: per(sums.off_rush_yds),
    firstDownsPg: per(sums.off_1st_downs),
    yapg: per(sums.def_pass_yds + sums.def_rush_yds),
    passApg: per(sums.def_pass_yds),
    rushApg: per(sums.def_rush_yds),
    thirdPct: pct(sums.off_3rd_down_conv, sums.off_3rd_down_att),
    fourthPct: pct(sums.off_4th_down_conv, sums.off_4th_down_att),
    // Red zone % is SCORING % (TD + FG) per trip -- Madden's own definition,
    // confirmed against its off_red_zone_pct (2 TD + 1 FG in 6 trips = 50).
    rzPct: pct(sums.off_red_zone_tds + sums.off_red_zone_fgs, sums.off_red_zones),
    defRzPct: pct(sums.def_red_zone_tds + sums.def_red_zone_fgs, sums.def_red_zones),
    sacks: sums.def_sacks,
    sacksAllowed: sums.off_sacks,
    takeaways: sums.to_takeaways,
    giveaways: sums.to_giveaways,
    toDiff: sums.to_takeaways - sums.to_giveaways,
    penPg: per(sums.penalties),
    penYpg: per(sums.penalty_yds),
  };
}

// A season is ~500 rows, so when the server honors the season filter one
// read is complete. Base44 filters aren't always honored, though, and an
// ignored filter would return an arbitrary capped slice of the whole table
// -- non-empty, so listMatching() would accept it and silently drop rows.
// Only trust the narrow read when every row really is from that season;
// otherwise page through the table newest-season-first.
async function fetchSeasonTeamStats(season) {
  const PAGE = 5000;
  const match = (r) => r.season_index === season;
  try {
    const narrow = await list("TeamStat", { season_index: season }, { limit: PAGE });
    if (narrow.length && narrow.length < PAGE && narrow.every(match)) return narrow;
  } catch (err) {
    console.error("[TEAMSTATS] narrow read failed:", err.message);
  }
  const out = [];
  for (let page = 0; page < 20; page++) {
    const rows = await list("TeamStat", {}, { sort: "-season_index", limit: PAGE, skip: page * PAGE });
    out.push(...rows.filter(match));
    if (rows.length < PAGE) break;
    // Sorted newest season first: once a page ends before this season, done.
    if ((rows[rows.length - 1]?.season_index ?? 0) < season) break;
  }
  return out;
}

async function latestTeamStatSeason() {
  const rows = await list("TeamStat", {}, { sort: "-season_index", limit: 1 });
  return rows[0]?.season_index ?? null;
}

// Every team's regular-season summary for one season, keyed by canonical
// (lowercased TeamMap) name, plus display names/abbreviations.
async function getSeasonTeamSummaries(season) {
  const teamMap = await pollCached("teamstats:TeamMap", 10 * 60_000, () =>
    list("TeamMap", {}, { limit: 1000 })
  );

  // team_id -> canonical name key, preferring rows that carry an abbr (the
  // current cycle's import), the same rule as the site's buildTeamIdToName.
  const keyById = new Map();
  const displayByKey = new Map();
  for (const t of teamMap) {
    if (t?.team_id == null || !t.team_name) continue;
    const key = String(t.team_name).trim().toLowerCase();
    const id = Number(t.team_id);
    if (!keyById.has(id) || t.team_abbrName) keyById.set(id, key);
    if (!displayByKey.has(key) || t.team_abbrName) {
      displayByKey.set(key, { name: t.team_name, abbr: t.team_abbrName ?? "" });
    }
  }

  const seasonRows = await pollCached(`teamstats:season:${season}`, 2 * 60_000, () =>
    fetchSeasonTeamStats(season)
  );

  // Regular season only. Preseason (stage_index 0) is junk the site already
  // cleans up; any other stage is kept out so playoff games don't skew
  // regular-season averages and ranks.
  const byTeamWeek = new Map();
  for (const r of seasonRows) {
    if (r.stage_index != null && r.stage_index !== 1) continue;
    const key = keyById.get(Number(r.team_id));
    if (!key) continue;
    if (!byTeamWeek.has(key)) byTeamWeek.set(key, new Map());
    const weeks = byTeamWeek.get(key);
    const prev = weeks.get(r.week_index);
    if (!prev || newerImport(r, prev)) weeks.set(r.week_index, r);
  }

  const summaries = new Map();
  for (const [key, weeks] of byTeamWeek) {
    summaries.set(key, {
      ...summarizeTeamRows([...weeks.values()]),
      ...(displayByKey.get(key) ?? { name: key, abbr: "" }),
    });
  }
  return summaries;
}

/**
 * Teams ranked on one /teamstats category, best first. Ties share a rank
 * ("1, 2, 2, 4"). Returns every team with data (count only limits display).
 */
export async function getTeamStatLeaders(category, seasonNumber) {
  const cat = TEAM_STAT_CATEGORIES[category] ?? TEAM_STAT_CATEGORIES[DEFAULT_TEAM_STAT_CATEGORY];
  const season = seasonNumber ?? (await latestTeamStatSeason());
  if (season == null) return { category, label: cat.label, season: null, rows: [] };

  const summaries = await getSeasonTeamSummaries(season);
  const scored = [...summaries.values()]
    .map((s) => ({ s, v: cat.value(s) }))
    .filter(({ v }) => v != null && Number.isFinite(v))
    .sort((a, b) => (cat.low ? a.v - b.v : b.v - a.v) || a.s.name.localeCompare(b.s.name));

  const rows = scored.map(({ s, v }, i) => {
    let rank = i + 1;
    if (i > 0 && scored[i - 1].v === v) rank = undefined; // filled below
    return {
      rank,
      value: v,
      teamName: s.name,
      abbr: s.abbr,
      wins: s.wins,
      losses: s.losses,
      ties: s.ties,
      games: s.games,
      detail: cat.detail ? cat.detail(s) : null,
    };
  });
  for (let i = 0; i < rows.length; i++) if (rows[i].rank == null) rows[i].rank = rows[i - 1].rank;

  return { category, label: cat.label, fmt: cat.fmt, season, rows, teamCount: summaries.size };
}
