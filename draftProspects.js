// draftProspects.js — draft prospects for /prospect, as members may see them.
//
// The Vault decides what a scouting gate reveals. Its scoutBoard function
// returns the rows a member gets on the site: unlocked fields only, and a
// masked estimate in place of each rating. Nothing here may use the real
// ratings: a range worked out from a real rating can be worked backwards.
//
// If scoutBoard can't be read, prospects still load, with every rating
// dropped and the card saying where to find them.

import { list, getScoutBoard } from "./vault.js";

const TTL_MS = 300_000; // 5 minutes, same as vault.js's player cache

// What a raw row may contribute without the Vault's masking, by gate.
const OPEN = ["id", "draft_class_season", "player_fullName", "player_position", "college", "college_year",
  "headshot_url", "portrait_url", "declaration_uncertain", "overall_rank", "position_rank", "height", "weight", "age"];
const AT_GATE = { 2: ["archetype", "college_stats_by_season"], 3: ["overall_grade", "round_projection", "bust_risk", "strengths", "weaknesses"] };

/** Gate-safe rows built from raw ones: same classes and fields as the Vault's board, no ratings. */
export function withoutRatings(rows, gates) {
  const level = new Map(), closed = new Set();
  for (const g of gates) {
    const s = g.draft_class_season, n = Number(g.gate_level);
    if (g.is_archived) closed.add(s);
    // Two gates for one class is a mistake; the Vault treats it as no intel.
    level.set(s, level.has(s) || ![0, 1, 2, 3, 4].includes(n) ? 0 : n);
  }
  return rows
    .filter((p) => p.is_active === true && !p.is_drafted && level.has(p.draft_class_season) && !closed.has(p.draft_class_season))
    .map((p) => {
      const gate = level.get(p.draft_class_season);
      const keep = [...OPEN, ...Object.entries(AT_GATE).flatMap(([g, f]) => (gate >= Number(g) ? f : []))];
      return { ...Object.fromEntries(keep.map((k) => [k, p[k] ?? null])), scouting_gate: gate, ratings_unavailable: true };
    });
}

/** The class's gate from a loaded row: 0 No Intel, 1 First Look, 2 Film Study, 3 Advanced Scouting, 4 Full Dossier. */
export const gateOf = (p) => ([1, 2, 3, 4].includes(Number(p?.scouting_gate)) ? Number(p.scouting_gate) : 0);

let _cache = { at: 0, rows: [] };
let _refresh = null;

async function load() {
  let rows;
  try {
    rows = await getScoutBoard();
  } catch (err) {
    console.warn(`[PROSPECT] gated board unavailable, hiding ratings: ${err.message}`);
    const [raw, gates] = await Promise.all([
      list("DraftProspect", {}, { limit: 5000, reuse: true }),
      list("ScoutingGate", {}, { limit: 500 }),
    ]);
    rows = withoutRatings(raw, gates);
  }
  _cache = { at: Date.now(), rows };
  console.log(`[PROSPECT] ${rows.length} draft prospects cached`);
  return rows;
}

function refreshInBackground() {
  _refresh ??= load()
    .catch((err) => {
      console.error("[PROSPECT] background refresh failed:", err.message);
      return _cache.rows;
    })
    .finally(() => {
      _refresh = null;
    });
  return _refresh;
}

export async function warmProspectCache() {
  await refreshInBackground();
}

async function getAllProspects() {
  if (!_cache.rows.length) return refreshInBackground();
  if (Date.now() - _cache.at >= TTL_MS) refreshInBackground();
  return _cache.rows;
}

// Exact > starts-with > word-match > substring, then by draft rank.
function search(all, text, season) {
  const q = (text ?? "").trim().toLowerCase();
  return all
    .filter((p) => season == null || p.draft_class_season === season)
    .map((p) => {
      const n = (p.player_fullName ?? "").toLowerCase();
      const words = n.split(/\s+/);
      let tier = 0;
      if (!q) tier = 1;
      else if (n === q) tier = 4;
      else if (n.startsWith(q)) tier = 3;
      else if (words.some((w) => w.startsWith(q))) tier = 2;
      else if (n.includes(q)) tier = 1;
      return { p, tier };
    })
    .filter((x) => x.tier > 0)
    .sort((a, b) => b.tier - a.tier || (a.p.overall_rank ?? 999) - (b.p.overall_rank ?? 999));
}

// Suggestions for autocomplete. /prospect asks for season first, so the list
// is already narrowed to that draft class by the time a name is typed.
export async function suggestProspects(partial, limit = 25, { season } = {}) {
  return search(await getAllProspects(), partial, season).slice(0, limit).map(({ p }) => {
    const bits = [p.player_position, p.college, p.draft_class_season ? `S${p.draft_class_season}` : null].filter(Boolean);
    const label = `${p.player_fullName}${bits.length ? ` — ${bits.join(" · ")}` : ""}`;
    return { name: label.slice(0, 100), value: p.id };
  });
}

// Draft classes open for scouting, most recent first. Feeds the "season"
// option's autocomplete (an Integer option, so the value stays numeric).
export async function suggestDraftSeasons(partial, limit = 25) {
  const all = await getAllProspects();
  const q = String(partial ?? "").trim();
  return [...new Set(all.map((p) => p.draft_class_season).filter((s) => s != null))]
    .sort((a, b) => b - a)
    .filter((s) => String(s).includes(q))
    .slice(0, limit)
    .map((s) => ({ name: `Season ${s}`, value: s }));
}

export async function getProspectById(id) {
  return (await getAllProspects()).find((p) => p.id === id) ?? null;
}

// For a name typed as free text instead of picked from the dropdown.
export async function findProspect(nameInput, { season } = {}) {
  if (!(nameInput ?? "").trim()) return { matches: [], unambiguous: false };
  const found = search(await getAllProspects(), nameInput, season);
  return {
    matches: found.map((x) => x.p),
    unambiguous: found.length === 1 || found.filter((x) => x.tier === 4).length === 1,
  };
}
