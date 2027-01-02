// playerCard.js — the /player card, one image per dropdown view:
//
//   overview  contract, key ratings for the position, abilities
//   ratings   every rating on file
//   weekly    the latest season's game-by-game lines
//   season    season-by-season totals
//
// Every view shares the same top: the player's cut-out photo on team colour
// under foil tinted by their dev trait, with their jersey number behind, name, and overall. The rating picks,
// money formatting and stat lines are the text card's (embeds.js playerEmbed).
// A rostered player's ratings are public, so exact values show.

import { normalizeAbbr } from './emoji.js';
import { TEAMS } from './teamLogos.js';
import {
  fmtMoney, fullRatings, blockingRatings, relevantRatings, weeklyStatLine, seasonStatLines,
} from './embeds.js';
import {
  div, WIDE, PAD, INNER, INK, QUIET, LINE, teamLook, loadPortrait, devTag, img, wide, fitWide,
  quiet, heading, fact, meter,
} from './wideCard.js';
import { renderStage, wallScene, wallFront, standIn, playerFoil, statTiles, RAISED, SHADED, GLASS } from './stage.js';

export { loadPortrait };

// Framing for EA portraits inside a round medallion (the weekly digest).
export const PORTRAIT_FRAMING = { scale: 1.05, originY: 0.5, dy: 0.06 };

const PHOTO = 330, HERO = 340;
const ABILITY_COLORS = { Platinum: '#E5E7EB', Gold: '#F2C94C', Silver: '#B9BEC7', Bronze: '#D69E6B' };
const SUFFIX = /^(jr|sr|ii|iii|iv|v|vi)\.?$/i;

/** "Byron Murphy II" -> ["Byron", "Murphy II"]. A single name has no first part. */
export function splitName(full) {
  const parts = String(full || 'Unknown').trim().split(/\s+/);
  const keep = parts.length > 2 && SUFFIX.test(parts[parts.length - 1]) ? 2 : 1;
  return [parts.slice(0, -keep).join(' '), parts.slice(-keep).join(' ')];
}

function heightText(h) {
  if (h == null || h === '') return '—';
  if (!/^\d+$/.test(String(h).trim())) return String(h);
  const inches = parseInt(h, 10);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

const numberOf = (p) => (/^\d{1,2}$/.test(String(p.player_jerseyNum ?? '').trim()) ? String(p.player_jerseyNum).trim() : null);

function hero(p, look) {
  const [first, last] = splitName(p.player_fullName);
  const number = numberOf(p), textW = WIDE - PHOTO - PAD - 20;
  return div({ height: HERO, position: 'relative', color: '#FFFFFF' }, [
    div({ position: 'absolute', left: PHOTO + 20, top: 0, width: textW, height: HERO, flexDirection: 'column', justifyContent: 'space-between', padding: `${PAD}px 0` }, [
      div({ alignItems: 'center' }, [
        look.logo ? img(look.logo, 38, 38, { marginRight: 12 }) : null,
        div({ fontSize: 18, ...SHADED }, [look.nick, p.player_position, number ? `#${number}` : null].filter(Boolean).join('  ·  ')),
      ].filter(Boolean)),
      div({ flexDirection: 'column' }, [
        first ? div({ fontSize: 26, marginBottom: 4, ...SHADED }, first) : null,
        wide(last.toUpperCase(), fitWide(last.toUpperCase(), textW, 62), RAISED),
      ].filter(Boolean)),
      div({ alignItems: 'flex-end' }, [
        wide(p.player_ovr ?? '—', 80, RAISED),
        div({ flexDirection: 'column', marginLeft: 14, alignItems: 'flex-start' }, [
          devTag(p.player_devTrait),
          div({ fontSize: 17, marginTop: 8, marginBottom: 2, ...SHADED }, 'Overall'),
        ].filter(Boolean)),
      ]),
    ]),
  ].filter(Boolean));
}

const section = (title, body) => div({ flexDirection: 'column', padding: `26px ${PAD}px 0` }, [heading(title), ...[].concat(body)]);

/** Ratings in columns, read top to bottom. */
function ratingColumns(p, pairs, color, cols) {
  const gap = 28, width = (INNER - gap * (cols - 1)) / cols, rows = Math.ceil(pairs.length / cols);
  return div({ justifyContent: 'space-between' }, Array.from({ length: cols }, (_, c) =>
    div({ flexDirection: 'column', width }, pairs.slice(c * rows, (c + 1) * rows).map(([label, k]) => meter(label, p[k], width, color)))));
}

function overviewBody(p, color) {
  const length = p.player_contractLength, left = p.player_contractYrsLeft;
  const out = [section('Contract', div({}, [
    fact('Years left', left != null ? (length != null ? `${left} of ${length}` : left) : '—'),
    fact('Cap hit', fmtMoney(p.player_capHit)),
    fact('Salary', fmtMoney(p.player_contractSalary)),
    fact('Bonus', fmtMoney(p.player_contractBonus)),
    fact('Savings', fmtMoney(p.player_capSavings)),
    fact('Penalty', fmtMoney(p.player_capPenalty)),
  ]))];
  const pairs = relevantRatings(p);
  if (pairs.length) out.push(section('Key ratings', ratingColumns(p, pairs, color, 2)));
  const abilities = Array.isArray(p.abilities) ? p.abilities.filter((a) => a?.title) : [];
  if (abilities.length) {
    out.push(section('Abilities', div({ flexWrap: 'wrap' }, abilities.map((a) =>
      div({ ...GLASS, borderLeft: `4px solid ${ABILITY_COLORS[a.rank] || INK}`, padding: '8px 14px', marginRight: 10, marginBottom: 8, fontSize: 16 }, a.title)))));
  }
  return out;
}

function ratingsBody(p, color) {
  const pairs = fullRatings(p), blocking = blockingRatings(p);
  return [
    section('Full ratings', pairs.length ? ratingColumns(p, pairs, color, 3) : quiet('No ratings on file.')),
    // Tight ends only: blocking gets its own section.
    blocking.length ? section('Blocking', ratingColumns(p, blocking, color, 3)) : null,
  ];
}

const statRow = (when, lines) => div({ borderTop: LINE, padding: '10px 0' }, [
  div({ width: 150, flexShrink: 0, fontSize: 16, color: QUIET }, when),
  div({ flexDirection: 'column', flex: 1 }, lines.map((l, i) => div({ fontSize: 16, marginTop: i ? 4 : 0 }, l))),
]);

function weeklyBody(weekly) {
  const all = weekly?.weeks ?? [];
  const rows = all.slice(0, 12).map((w) => [w, weeklyStatLine(w)]).filter(([, line]) => line);
  return [section(weekly?.season != null ? `Season ${weekly.season} by week` : 'By week', rows.length
    ? rows.map(([w, line]) => statRow(`Week ${w.week_index ?? '?'}`, [line.split(' • ').join('  ·  ')]))
    : quiet(all.length ? 'No recorded stats in these weeks.' : 'No weekly stats on file for this player.'))];
}

function seasonBody(seasonRows) {
  const all = Array.isArray(seasonRows) ? seasonRows : [];
  const rows = all.slice(0, 8).map((r) => [r, seasonStatLines(r)]).filter(([, parts]) => parts.length);
  return [section('By season', rows.length
    ? rows.map(([r, parts]) => statRow(`Season ${r.season}${r.gamesPlayed ? ` · ${r.gamesPlayed} GP` : ''}`, parts))
    : quiet(all.length ? 'No recorded stats in these seasons.' : 'No season stats on file for this player.'))];
}

/**
 * @param {object} p      Player row
 * @param {object} team   roster/team row from getRosterFor (may be null)
 * @param {string} view   "overview" | "ratings" | "weekly" | "season"
 * @param {object} data   { weekly, season } for those views
 * @returns {Promise<Buffer>} JPEG
 */
export async function renderPlayerCard(p, team = null, view = 'overview', data = {}) {
  // Some rows carry only the abbreviation; the look is keyed by name.
  const abbr = normalizeAbbr(team?.team_abbrName ?? p.team_abbrName);
  const teamName = team?.team_name || p.team_name || TEAMS[abbr]?.name || '';
  const [look, photo] = await Promise.all([teamLook(teamName), loadPortrait(p.portraitId)]);
  const yrs = p.player_yrsPro != null ? Number(p.player_yrsPro) : null;
  const foil = playerFoil(p.player_devTrait);
  const body =
    view === 'ratings' ? ratingsBody(p, foil.bar)
      : view === 'weekly' ? weeklyBody(data.weekly)
        : view === 'season' ? seasonBody(data.season)
          : overviewBody(p, foil.bar);
  return renderStage([
    hero(p, look),
    statTiles([
      ['Age', p.player_age ?? '—'],
      ['Height', heightText(p.player_height)],
      ['Weight', p.player_weight ? `${p.player_weight} lb` : '—'],
      ['Season', yrs == null ? '—' : yrs === 0 ? 'Rookie' : `Year ${yrs + 1}`],
    ]),
    ...body.filter(Boolean),
    div({ height: PAD + 4 }, []),
  ], {
    floor: HERO - 3,
    scene: wallScene({ height: HERO, number: numberOf(p), areas: [{ look, foil, from: 0, to: WIDE, light: 165 }] }),
    front: wallFront({ height: HERO, foils: [foil] }),
    figures: [standIn(photo, look, foil, { x: -6, y: HERO - PHOTO, size: PHOTO })],
  });
}
