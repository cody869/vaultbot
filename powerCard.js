// powerCard.js — the /power graphic: all 32 teams, the top five on bigger cards.
//
// The layout is fixed, so this writes the SVG directly instead of going through
// satori; resvg can then outline the logos. Team logos are the vector files in
// logos/svg, so nothing is downloaded while drawing.

import fs from 'fs';
import { fileURLToPath } from 'url';
import { Resvg } from '@resvg/resvg-js';
import { abbrFromName } from './emoji.js';
import { safeName } from './embeds.js';

const W = 1080, H = 1350, PAD = 44, INNER = W - PAD * 2;
const BG = '#090A0C', INK = '#F1F4F9', QUIET = '#A3A9B3', UP = '#3DD585', DOWN = '#FF6B6B';
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const FONTS = ['Saira-SemiBold', 'SairaCondensed-SemiBold', 'SairaCondensed-Bold', 'SairaCondensed-ExtraBold'].map((f) => here(`./fonts/${f}.ttf`));

// Team colours that hold up as a panel on black; several official primaries are near black.
const COLORS = {
  ARI: '#97233F', ATL: '#A71930', BAL: '#3A2A9C', BUF: '#00338D', CAR: '#0085CA', CHI: '#C83803', CIN: '#FB4F14', CLE: '#FF3C00',
  DAL: '#1F4FB5', DEN: '#FB4F14', DET: '#0076B6', GB: '#2F6B4F', HOU: '#C41230', IND: '#1A5CA8', JAX: '#00808F', KC: '#E31837',
  LAC: '#0080C6', LAR: '#1B52C4', LV: '#7D8488', MIA: '#008E97', MIN: '#6A3BAF', NE: '#C60C30', NO: '#9C8554', NYG: '#2A4BB0',
  NYJ: '#1B7F58', PHI: '#0B7A84', PIT: '#C48A00', SEA: '#4C8F1C', SF: '#C8102E', TB: '#D50A0A', TEN: '#3F7FC0', WAS: '#8C2633',
};

const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const short = (s, n) => ([...s].length > n ? `${[...s].slice(0, n - 1).join('').trim()}…` : s);

const COND = 'condensed', SANS = 'Saira';
// Each condensed weight is a family of its own, by the name inside its font file.
const CONDENSED = { 600: 'Saira Condensed SemiBold', 700: 'Saira Condensed Condensed', 800: 'Saira Condensed ExtraBold' };
const face = (size, weight, fill, font) => `font-family="${font === COND ? CONDENSED[weight] : font}" font-size="${size}" font-weight="${weight}" font-stretch="${font === COND ? 'condensed' : 'normal'}" fill="${fill}"`;
const text = (x, y, s, size, { weight = 700, fill = INK, font = COND, anchor = 'start', spacing = 0 } = {}) =>
  `<text x="${x}" y="${y}" ${face(size, weight, fill, font)} text-anchor="${anchor}" letter-spacing="${spacing}">${esc(s)}</text>`;
/** Pieces of one line in different sizes, each `gap` after the last. */
const line = (x, y, parts) => `<text x="${x}" y="${y}">${parts.map(([s, size, weight, font, gap = 0, fill = INK]) =>
  `<tspan dx="${gap}" ${face(size, weight, fill, font)}>${esc(s)}</tspan>`).join('')}</text>`;

const measured = new Map();
/** Drawn width of a piece of SVG text. */
function widthOf(svg) {
  if (!measured.has(svg)) {
    if (measured.size > 500) measured.clear();
    measured.set(svg, new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="400">${svg}</svg>`, { font: { fontFiles: FONTS, loadSystemFonts: false } }).getBBox()?.width ?? 0);
  }
  return measured.get(svg);
}
const shrink = (width, room) => Math.min(1, room / Math.max(1, width));
/** A line() that gets smaller when it would pass `room`. */
function fitLine(x, y, parts, room) {
  const k = shrink(widthOf(line(0, 200, parts)), room);
  return line(x, y, parts.map(([s, size, weight, font, gap = 0, fill = INK]) => [s, size * k, weight, font, gap * k, fill]));
}

const files = new Map();
const dataUri = (path, type) => {
  if (!files.has(path)) files.set(path, `data:image/${type};base64,${fs.readFileSync(here(path)).toString('base64')}`);
  return files.get(path);
};
const logo = (abbr, x, y, w, h, glow) => (COLORS[abbr]
  ? `<image x="${x}" y="${y}" width="${w}" height="${h}" filter="url(#${glow})" href="${dataUri(`./logos/svg/${abbr}.svg`, 'svg+xml')}"/>` : '');

/** Arrow and number ending at x, a dash for no change, nothing without a previous rank. */
function movement(n, x, mid, size) {
  if (n == null) return '';
  if (!n) return `<rect x="${x - 12}" y="${mid - 1.5}" width="12" height="3" fill="#5B6370"/>`;
  const a = size * 0.58, h = a * 0.84, left = x - String(Math.abs(n)).length * size * 0.44 - a - 5, top = mid - h / 2, fill = n > 0 ? UP : DOWN;
  const path = n > 0 ? `M${left + a / 2} ${top}l${a / 2} ${h}h${-a}z` : `M${left + a / 2} ${top + h}l${a / 2} ${-h}h${-a}z`;
  return `<path d="${path}" fill="${fill}"/>${text(x, mid + size * 0.35, Math.abs(n), size, { fill, anchor: 'end' })}`;
}

const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}`;

/** PowerRanking rows, in rank order, as the card needs them. */
export function powerTeams(rows) {
  return rows.slice(0, 32).map((r) => {
    const name = String(r.team_name || ''), nick = name.split(/\s+/).pop() || 'Unknown';
    return {
      rank: r.rank, nick, city: name.slice(0, name.length - nick.length).trim(), abbr: abbrFromName(name), record: r.record || '',
      // display_name only: a username may be an email address.
      owner: safeName(r.display_name), margin: Number.isFinite(r.point_diff_per_game) ? signed(r.point_diff_per_game) : null,
      moved: r.previous_rank ? r.previous_rank - r.rank : null,
    };
  });
}

/** "Season 88 — Week 14" reads as "Season 88, after Week 14". */
export const powerPeriod = (week) => String(week ?? 'Latest').replace(/^(Season \d+)\s*[—–-]\s*(Week \d+)$/, '$1, after $2');

/** The biggest move up (1) or down (-1), or null when nobody moved that way. */
export function biggestMove(teams, way) {
  const most = Math.max(0, ...teams.map((t) => (t.moved ?? 0) * way));
  if (!most) return null;
  const names = teams.filter((t) => (t.moved ?? 0) * way === most).map((t) => t.nick);
  return `${way > 0 ? 'Up' : 'Down'} ${most}: ${names.length > 2 ? `${names[0]} and ${names.length - 1} others` : names.join(' & ')}`;
}

function first(t) {
  const y = 182, h = 252, x = 470, c = COLORS[t.abbr] ?? '#4A4A52';
  const room = W - PAD - 24 - x, name = t.nick.toUpperCase();
  const size = 92 * shrink(widthOf(text(0, 200, name, 92, { weight: 800 })), room);
  return `<linearGradient id="one" x1="0" y1="0" x2="1" y2=".12"><stop offset="0" stop-color="${c}"/><stop offset=".78" stop-color="${mix(c, BG, 0.62)}"/></linearGradient>
    <rect x="${PAD}" y="${y}" width="${INNER}" height="${h}" fill="url(#one)"/>${text(132, y + 214, t.rank, 270, { weight: 800, anchor: 'middle', spacing: -8 })}
    ${logo(t.abbr, 210, y + 26, 226, 200, 'big')}${text(x, y + 58, t.city, 29, { weight: 600, font: SANS, fill: mix(INK, c, 0.12) })}
    ${text(x, y + 142, name, size, { weight: 800, spacing: -0.5 })}
    ${fitLine(x, y + 204, [
    [t.record, 32, 700, COND], ...(t.margin ? [[t.margin, 32, 700, COND, 30], ['points a game', 25, 600, SANS, 7]] : []),
    ['Owner:', 25, 600, SANS, 30], [short(t.owner, 24), 32, 700, COND, 7],
  ], room)}`;
}

function card(t, i) {
  const w = (INNER - 10) / 2, h = 124, x = PAD + (i % 2) * (w + 10), y = 444 + Math.floor(i / 2) * (h + 10), c = COLORS[t.abbr] ?? '#4A4A52';
  return `<linearGradient id="c${i}" x1="0" y1="0" x2="1" y2=".25"><stop offset="0" stop-color="${mix(c, '#111318', 0.38)}"/><stop offset=".88" stop-color="#14171D"/></linearGradient>
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#c${i})"/>${text(x + 42, y + 90, t.rank, 84, { weight: 800, anchor: 'middle' })}
    ${logo(t.abbr, x + 78, y + 20, 94, 84, 'mid')}${text(x + 188, y + 62, t.nick.toUpperCase(), 42)}
    ${fitLine(x + 188, y + 96, [[t.record, 20, 600, SANS, 0, '#DDE2EA'], ...(t.margin ? [[`${t.margin} points a game`, 20, 600, SANS, 15, '#DDE2EA']] : [])], w - 188 - 72)}
    ${movement(t.moved, x + w - 20, y + h / 2, 28)}`;
}

function row(t, i) {
  const w = (INNER - 44) / 3, h = 60, x = PAD + Math.floor(i / 9) * (w + 22), y = 718 + (i % 9) * h, mid = y + h / 2;
  const record = { weight: 600, fill: '#C6CCD6', anchor: 'end' }, end = x + w - (Math.abs(t.moved ?? 0) > 9 ? 46 : 40);
  const size = 26 * shrink(widthOf(text(0, 200, t.nick, 26)), end - widthOf(text(200, 200, t.record, 24, record)) - 10 - (x + 105));
  return `<rect x="${x}" y="${y + h - 1}" width="${w}" height="1" fill="#262B34"/>${text(x + 34, mid + 11, t.rank, 31, { fill: QUIET, anchor: 'end' })}
    ${logo(t.abbr, x + 45, mid - 21, 50, 42, 'small')}${text(x + 105, mid + 9, t.nick, size)}
    ${text(end, mid + 8, t.record, 24, record)}${movement(t.moved, x + w, mid, 22)}`;
}

/** An even outline round a logo, so dark ones stand out from the background. */
const outline = (id, r, opacity, shadow = '') => `<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="${r}"/><feGaussianBlur stdDeviation="${r * 0.6}"/>
  <feComponentTransfer result="o"><feFuncR type="linear" slope="0" intercept="1"/><feFuncG type="linear" slope="0" intercept="1"/><feFuncB type="linear" slope="0" intercept="1"/><feFuncA type="linear" slope="${opacity}"/></feComponentTransfer>
  ${shadow ? '<feGaussianBlur in="SourceAlpha" stdDeviation="9"/><feOffset dy="8"/><feComponentTransfer result="s"><feFuncA type="linear" slope=".5"/></feComponentTransfer>' : ''}
  <feMerge>${shadow ? '<feMergeNode in="s"/>' : ''}<feMergeNode in="o"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;

let last = null;
/** @returns {Promise<Buffer>} PNG, 2160×2700. The same rankings are only drawn once. */
export async function renderPowerCard({ week, rows }) {
  const teams = powerTeams(rows), key = JSON.stringify([week, teams]);
  if (last?.key === key) return last.png;
  const [one, ...rest] = teams;
  const moves = [[biggestMove(teams, 1), UP], [biggestMove(teams, -1), DOWN]].filter(([s]) => s);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${outline('big', 1, 0.6, 'yes')}${outline('mid', 1, 0.75)}${outline('small', 0.8, 0.9)}</defs>
    <rect width="${W}" height="${H}" fill="${BG}"/>${text(PAD, 116, 'POWER RANKINGS', 104, { weight: 800, spacing: -0.5 })}
    ${text(PAD, 160, powerPeriod(week), 27, { weight: 600, font: SANS, fill: QUIET })}<image x="892" y="22" width="158" height="158" href="${dataUri('./logos/vault-logo.png', 'png')}"/>
    ${one ? first(one) : ''}${rest.slice(0, 4).map(card).join('')}${rest.slice(4).map(row).join('')}
    ${line(PAD, 1318, moves.map(([s, fill], i) => [s, 22, 600, SANS, i ? 28 : 0, fill]))}${text(W - PAD, 1318, 'xcfl-companion.com', 22, { weight: 600, font: SANS, fill: '#2DD2CA', anchor: 'end' })}</svg>`;
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: W * 2 }, font: { fontFiles: FONTS, loadSystemFonts: false, defaultFontFamily: SANS } }).render().asPng();
  last = { key, png };
  return png;
}

/** What the picture shows, for screen readers. */
export const describePower = ({ week, rows }) => `Power rankings, ${powerPeriod(week)}. ${powerTeams(rows).map((t) => `${t.rank}. ${t.nick} ${t.record}`).join(', ')}`;
