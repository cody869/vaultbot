// compareCard.js — the /compare graphic: two players, rating by rating.
// Uses the same rating picks as the text version (embeds.js compareEmbed).

import { fmtMoney, comparableRatings } from './embeds.js';
import { splitName } from './playerCard.js';
import {
  div, WIDE, INNER, PAD, INK, QUIET, DIM, LINE, teamLook, loadFaces, devTag, bar, wide, fitWide,
} from './wideCard.js';
import { renderStage, wallScene, wallFront, standIn, playerFoil, RAISED, SHADED } from './stage.js';

const HALF = WIDE / 2;
const MID = 160;
const ARM = (INNER - MID) / 2;
const PHOTO = 292, HERO = 372;
const has = (v) => v != null && v !== '';

function corner(p, look, left) {
  const [first, last] = splitName(p.player_fullName);
  const name = last.toUpperCase();
  const outside = left ? { left: PAD } : { right: PAD };
  const align = left ? 'flex-start' : 'flex-end';
  return div({ width: HALF, height: HERO, color: '#FFFFFF', position: 'relative' }, [
    div({ position: 'absolute', top: PAD, flexDirection: 'column', alignItems: align, ...outside }, [
      wide(has(p.player_ovr) ? p.player_ovr : '—', 78, RAISED),
      div({ fontSize: 17, marginTop: 8, marginBottom: 12, ...SHADED }, 'Overall'),
      devTag(p.player_devTrait),
    ].filter(Boolean)),
    div({ position: 'absolute', left: 0, bottom: 0, width: HALF, height: 116, flexDirection: 'column', justifyContent: 'center', alignItems: align, padding: `0 ${PAD}px` }, [
      first ? div({ fontSize: 18, marginBottom: 3, ...SHADED }, first) : null,
      wide(name, fitWide(name, HALF - PAD * 2, 38), RAISED),
      div({ fontSize: 16, marginTop: 8, ...SHADED }, `${p.player_position ?? '?'}  ·  ${look.nick}`),
    ].filter(Boolean)),
  ]);
}

const row = (left, title, right, first) => div({ alignItems: 'center', height: 36, ...(first ? {} : { borderTop: LINE }) }, [
  div({ width: ARM, justifyContent: 'flex-end' }, [left]),
  div({ width: MID, justifyContent: 'center', fontSize: 15, color: QUIET }, title),
  div({ width: ARM }, [right]),
]);
const plain = (v) => div({ fontSize: 18 }, has(v) ? String(v) : '—');
const factRow = (title, a, b, first) => row(plain(a), title, plain(b), first);

/** Bars grow out from the middle; only the better value keeps its team colour. */
function ratingRow(title, a, b, lookA, lookB) {
  const arm = (value, other, look, left) => {
    const best = has(value) && (!has(other) || Number(value) >= Number(other));
    const pct = has(value) ? Math.max(3, Math.min(100, ((Number(value) - 30) / 69) * 100)) : 0;
    const number = div({ width: 48, justifyContent: left ? 'flex-end' : 'flex-start', fontSize: 20, color: best ? INK : DIM }, has(value) ? String(value) : '—');
    const line = bar(pct, 10, best ? look.bright : '#5A5961', { justifyContent: left ? 'flex-end' : 'flex-start' });
    return div({ width: ARM, alignItems: 'center' }, left ? [line, number] : [number, line]);
  };
  return row(arm(a, b, lookA, true), title, arm(b, a, lookB, false));
}

const term = (p) => (has(p.player_contractYrsLeft) ? `${p.player_contractYrsLeft} year${Number(p.player_contractYrsLeft) === 1 ? '' : 's'} left` : null);
const cap = (p) => (has(p.player_capHit) ? fmtMoney(p.player_capHit) : null);

/**
 * @param {object} a, b  Player rows
 * @param {object} opts  { teamA, teamB } roster rows (may be null), { values: { a, b } } trade values
 * @returns {Promise<Buffer>} JPEG
 */
export async function renderCompareCard(a, b, { teamA = null, teamB = null, values = {} } = {}) {
  const [lookA, lookB, [faceA, faceB]] = await Promise.all([
    teamLook(teamA?.team_name ?? a.team_name ?? ''),
    teamLook(teamB?.team_name ?? b.team_name ?? ''),
    loadFaces([a, b]),
  ]);
  const foils = [a, b].map((p) => playerFoil(p.player_devTrait));
  return renderStage([
    div({}, [corner(a, lookA, true), corner(b, lookB, false)]),
    div({ flexDirection: 'column', padding: `14px ${PAD}px 18px` }, [
      factRow('Age', a.player_age, b.player_age, true),
      factRow('Contract', term(a), term(b)),
      factRow('Cap hit', cap(a), cap(b)),
      has(values.a) || has(values.b) ? factRow('Trade value', values.a, values.b) : null,
      ...comparableRatings(a, b).map(([title, key]) => ratingRow(title, a[key], b[key], lookA, lookB)),
    ].filter(Boolean)),
  ], {
    floor: HERO - 3,
    scene: wallScene({ height: HERO, areas: [{ look: lookA, foil: foils[0], from: 0, to: HALF, light: 250 }, { look: lookB, foil: foils[1], from: HALF, to: WIDE, light: 550 }] }),
    front: wallFront({ height: HERO, foils, foot: 0.82, seam: `M${HALF} -10V${HERO + 10}` }),
    figures: [standIn(faceA, lookA, foils[0], { x: 108, y: 52, size: PHOTO, fade: 0.3 }), standIn(faceB, lookB, foils[1], { x: 400, y: 52, size: PHOTO, side: -1, fade: 0.3 })],
  });
}
