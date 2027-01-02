// compareCard.js — the /compare graphic: two player cards with the numbers between them.
// Uses the same rating picks as the text version (embeds.js compareEmbed).

import { fmtMoney, comparableRatings } from './embeds.js';
import { mix } from './svgKit.js';
import { NAMES, facts, text, fitted, small, arena, cut, page, miniCard, toJpeg } from './collectorCard.js';

const MID = 750, ROW = 46, CARD = 454;
const BEST = '#FFFFFF', LESS = '#98A1AF';
const has = (v) => v != null && v !== '';
const term = (p) => (has(p.player_contractYrsLeft) ? `${p.player_contractYrsLeft} year${Number(p.player_contractYrsLeft) === 1 ? '' : 's'} left` : null);
const cap = (p) => (has(p.player_capHit) ? fmtMoney(p.player_capHit) : null);

const plainRow = (title, a, b) => (y) => `${text(has(a) ? a : '—', 517, y, 32, small(700, BEST, 'start'))}${text(title, MID, y, 28, small(600, '#DDE2EA'))}${text(has(b) ? b : '—', 983, y, 32, small(700, BEST, 'end'))}`;

/** Bars grow out from the middle; only the better value keeps its team colour. */
const ratingRow = (title, a, b, A, B) => (y) => {
  const side = (value, other, c, left) => {
    const best = has(value) && (!has(other) || Number(value) >= Number(other));
    const w = has(value) ? Math.max(6, Math.min(1, (Number(value) - 30) / 69) * 218) : 0;
    return `${text(has(value) ? value : '—', left ? 517 : 983, y, 38, { anchor: left ? 'start' : 'end', fill: best ? BEST : LESS })}
      <rect x="${left ? 517 : 765}" y="${y + 7}" width="218" height="6" fill="#1A1F27"/><rect x="${left ? 735 - w : 765}" y="${y + 7}" width="${w}" height="6" fill="${best ? mix(c.team, BEST, 0.15) : '#4A515C'}"/>`;
  };
  return `${side(a, b, A, true)}${side(b, a, B, false)}${fitted(title, MID, y - 2, 28, 300, small(600, '#DDE2EA'))}`;
};

/**
 * @param {object} a, b  Player rows
 * @param {object} opts  { teamA, teamB } roster rows (may be null), { values: { a, b } } trade values
 * @returns {Promise<Buffer>} JPEG
 */
export async function renderCompareCard(a, b, { teamA = null, teamB = null, values = {} } = {}) {
  const A = facts(a, teamA), B = facts(b, teamB);
  const rows = [
    plainRow('Age', a.player_age, b.player_age),
    plainRow('Contract', term(a), term(b)),
    plainRow('Cap hit', cap(a), cap(b)),
    has(values.a) || has(values.b) ? plainRow('Trade value', values.a, values.b) : null,
    ...comparableRatings(a, b).map(([title, key]) => ratingRow(NAMES[key]?.[0] ?? title, a[key], b[key], A, B)),
  ].filter(Boolean);
  const H = Math.max(720, rows.length * ROW + 120), from = (H - rows.length * ROW) / 2 + 32, top = (H - CARD * 1.4) / 2;
  const half = (c, x, key) => arena(c, `M${x} 20h730v${H - 40}h-730z`, x, 20, 730, 90, 0.6, key);
  const cards = await Promise.all([miniCard(a, 32, top, CARD, 'a', { team: teamA }), miniCard(b, 1014, top, CARD, 'b', { team: teamB })]);
  return toJpeg(page(H, A, B, `${half(A, 20, 'l')}${half(B, 750, 'r')}<path d="${cut(495, 40, 510, H - 80, 22)}" fill="#07090C" fill-opacity=".93" stroke="url(#rim)" stroke-width="3"/>
    ${rows.map((row, i) => row(from + i * ROW)).join('')}${cards.join('')}`), 1500);
}
