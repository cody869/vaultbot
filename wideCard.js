// wideCard.js — the look shared by the player, trade, compare and team cards.
//
// It follows the Vault site (staging/charcoal.css in xcfl-vault-beta):
// charcoal, warm white, Archivo at its widest and heaviest for names and big
// numbers, Instrument Sans for everything else, square corners. Foil over
// team colour (stage.js) carries each card. Laid out 800 px wide and
// rasterized at 2x.

import fs from 'fs';
import { fileURLToPath } from 'url';
import { loadLogoDataUri } from './cardKit.js';
import { TEAMS, getTeam } from './teamLogos.js';
import { abbrFromName } from './emoji.js';
import { div, parseHex, toHex, visibleAccent, initialsOf } from './heroCard.js';

export { div };
export const WIDE = 800;
export const PAD = 24;
export const INNER = WIDE - PAD * 2;
export const BG = '#111113';
export const PANEL = '#1B1B1E';
export const INK = '#F3F2EC';
export const QUIET = '#A6A29B';
export const DIM = '#77746F';
export const LINE = '1px solid #2F2E33';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
export const SHIELD = here('./logos/XCFL.png');

let fonts = null;
export const loadFonts = () => (fonts ??= [
  { name: 'Wide', data: fs.readFileSync(here('./fonts/Archivo-Wide-Black.ttf')), weight: 900, style: 'normal' },
  { name: 'Sans', data: fs.readFileSync(here('./fonts/InstrumentSans-SemiBold.ttf')), weight: 600, style: 'normal' },
]);

// --- words and numbers -----------------------------------------------------

/** Name or number in the heavy wide face. */
export const wide = (text, size, style = {}) =>
  div({ fontFamily: 'Wide', fontSize: size, letterSpacing: -size * 0.03, lineHeight: 1, whiteSpace: 'nowrap', ...style }, String(text));

// Letter widths of Archivo-Wide-Black.ttf, in hundredths of the font size, for
// characters 32-126. Accented letters are close to the widest plain ones.
const WIDTHS = [
  29,39,60,77,75,117,106,32,39,39,43,75,38,42,38,31,81,73,81,81,82,81,82,76,83,82,37,38,75,75,75,74,124,95,93,94,93,86,81,101,101,40,76,99,79,118,101,101,86,101,94,88,88,99,94,123,96,97,88,39,31,39,75,68,36,81,80,81,80,81,53,80,79,34,34,77,34,120,79,81,80,80,52,75,55,79,75,117,83,75,68,39,29,39,75,
];

/** Largest size, up to `max`, at which the text fits `width` in the wide face. */
export function fitWide(text, width, max) {
  const ems = [...String(text)].reduce((n, c) => n + (WIDTHS[c.codePointAt(0) - 32] ?? 95) / 100 - 0.03, 0);
  return Math.min(max, Math.floor((width / Math.max(0.5, ems)) * 10) / 10);
}

export const quiet = (text, style = {}) => div({ fontSize: 15, color: QUIET, ...style }, String(text));

/** One line of text that ends in an ellipsis instead of wrapping. */
export const oneLine = (text, width, style = {}) =>
  ({ type: 'div', props: { style: { display: 'block', width, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...style }, children: String(text) } });

/** Section title. */
export const heading = (text, style = {}) => wide(String(text).toUpperCase(), 15, { marginBottom: 12, letterSpacing: -0.2, ...style });

/** A number over its name. */
export const fact = (title, value, style = {}) => div({ flexDirection: 'column', flex: 1, ...style }, [
  wide(value, 21), quiet(title, { fontSize: 14, marginTop: 7 }),
]);

// --- teams -----------------------------------------------------------------

const luminance = ([r, g, b]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/**
 * Card colours from a team or school colour. `field` is the colour for big
 * areas, `on` the text colour that reads on it, `bright` the version that
 * reads as a bar or line on charcoal. Grey when there is no colour.
 */
export function colorLook(hex) {
  const rgb = visibleAccent(parseHex(hex) || parseHex('#4A4A52'), 0.2);
  const light = luminance(rgb) > 0.57;
  return {
    field: toHex(rgb),
    on: light ? BG : '#FFFFFF',
    ghost: light ? 'rgba(0,0,0,0.13)' : 'rgba(255,255,255,0.13)',
    bright: toHex(visibleAccent(rgb, 0.5)),
  };
}

// Second team colours, for trim. The first ones are in teamLogos.js.
export const SECOND = {
  ARI: '#FFB612', ATL: '#A5ACAF', BAL: '#9E7C0C', BUF: '#C60C30', CAR: '#BFC0BF', CHI: '#DD4814', CIN: '#F4F3EE', CLE: '#FF3C00',
  DAL: '#869397', DEN: '#0A2343', DET: '#B0B7BC', GB: '#FFB612', HOU: '#A71930', IND: '#A2AAAD', JAX: '#D7A22A', KC: '#FFB81C',
  LAC: '#FFC20E', LAR: '#FFA300', LV: '#A5ACAF', MIA: '#FC4C02', MIN: '#FFC62F', NE: '#C60C30', NO: '#F4F3EE', NYG: '#A71930',
  NYJ: '#F4F3EE', PHI: '#A5ACAF', PIT: '#F4F3EE', SEA: '#69BE28', SF: '#B3995D', TB: '#D50A0A', TEN: '#4B92DB', WAS: '#FFB612',
};

/** Colours, name and logo for a team name. Unknown teams are grey with no logo. */
export async function teamLook(teamName) {
  const abbr = abbrFromName(teamName);
  const info = abbr && TEAMS[abbr] ? getTeam(abbr) : null;
  return {
    name: teamName || 'Free Agent',
    nick: info?.name ?? (teamName || 'Free Agent'),
    ...colorLook(info?.color),
    second: SECOND[abbr] ?? null,
    logo: info ? await loadLogoDataUri(info.logoUrl).catch(() => null) : null,
  };
}

// --- players ---------------------------------------------------------------

const SUFFIX = /^(jr|sr|ii|iii|iv|v|vi)\.?$/i;

/** "Byron Murphy II" -> ["Byron", "Murphy II"]. A single name has no first part. */
export function splitName(full) {
  const parts = String(full || 'Unknown').trim().split(/\s+/);
  const keep = parts.length > 2 && SUFFIX.test(parts[parts.length - 1]) ? 2 : 1;
  return [parts.slice(0, -keep).join(' '), parts.slice(-keep).join(' ')];
}

/** Inches, or text, as 6'2". */
export function heightText(h) {
  if (h == null || h === '') return '—';
  if (!/^\d+$/.test(String(h).trim())) return String(h);
  const inches = parseInt(h, 10);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}

/** Jersey number as text, or null. */
export const numberOf = (p) => (/^\d{1,2}$/.test(String(p.player_jerseyNum ?? '').trim()) ? String(p.player_jerseyNum).trim() : null);

// Same portrait sources as the app's PlayerPortrait.jsx: M27 face-cropped
// first, then the M26 image.
const PORTRAITS = [
  (id) => `https://ratings-images-prod.pulse.ea.com/madden-nfl-27/portraits/${id}.png?im=FaceCrop,padding=0.7;Resize=(640)&q=80`,
  (id) => `https://ratings-images-prod.pulse.ea.com/madden-nfl-26/portraits/${id}.png`,
];

/** EA portrait for a portraitId as a PNG data URI, or null. */
export async function loadPortrait(portraitId) {
  if (!portraitId) return null;
  for (const url of PORTRAITS) {
    try {
      return await loadLogoDataUri(url(String(portraitId).trim()));
    } catch {
      /* try the next source */
    }
  }
  return null;
}

/** Portraits for several players, in order. A missing one is null (drawn as initials). */
export const loadFaces = (players) => Promise.all(players.map((p) => loadPortrait(p?.portraitId)));

const DEV = { 3: ['X-Factor', '#FF7A70'], 2: ['Superstar', '#F2C94C'], 1: ['Star', '#C9D1DC'] };
/** { label, color } for a dev trait given as a number or a word; null for a normal player. */
export function devTrait(raw) {
  const t = String(raw ?? '').toLowerCase().trim();
  const level = t === '3' || /x-?factor/.test(t) ? 3 : t === '2' || t.includes('superstar') ? 2 : t === '1' || t === 'star' ? 1 : 0;
  return level ? { label: DEV[level][0], color: DEV[level][1] } : null;
}

export function devText(raw, size = 14, style = {}) {
  const d = devTrait(raw);
  return d ? div({ fontSize: size, color: d.color, ...style }, d.label) : null;
}

const TAG = { 'X-Factor': ['#F0564A', '#8E1510', '#FFFFFF'], Superstar: ['#FFDF7E', '#D0921A', BG], Star: ['#F4F7FA', '#98A3B2', BG] };
/** Dev trait as a lit tag, for use on team colour. */
export function devTag(raw) {
  const d = devTrait(raw);
  if (!d) return null;
  const [a, b, color] = TAG[d.label];
  return div({ fontSize: 15, color, padding: '6px 12px', background: `linear-gradient(135deg,${a},${b})`, borderTop: '1px solid rgba(255,255,255,0.65)', boxShadow: `0 0 16px ${a}99` }, d.label);
}

export const img = (src, width, height = width, style = {}) =>
  ({ type: 'img', props: { src, width, height, style: { objectFit: 'contain', ...style } } });

/** Cut-out photo standing on the bottom edge, or initials when there is none. */
export function cutout(photo, name, size, look) {
  return div({ width: size, height: size, flexShrink: 0, alignItems: photo ? 'flex-end' : 'center', justifyContent: 'center' },
    photo ? [img(photo, size)] : [wide(initialsOf(name), size * 0.3, { color: look.on, opacity: 0.55 })]);
}

/** Small square photo on the team colour, for lists. */
export const tile = (photo, name, size, look) =>
  div({ width: size, height: size, background: `linear-gradient(160deg,${look.bright},${look.field} 45%,rgba(0,0,0,0.55)),linear-gradient(0deg,${look.field},${look.field})`, overflow: 'hidden', flexShrink: 0 }, [cutout(photo, name, size, look)]);

/** A lit bar set into the card. */
export const bar = (pct, height, color, style = {}) => div({ flex: 1, height, background: 'rgba(0,0,0,0.5)', borderBottom: '1px solid rgba(255,255,255,0.13)', ...style }, [
  div({ width: `${pct}%`, height: height - 1, background: `linear-gradient(180deg,rgba(255,255,255,0.4),rgba(255,255,255,0) 55%),linear-gradient(90deg,${color}99,${color})`, boxShadow: `0 0 9px ${color}88` }, []),
]);

/** Rating with its bar. For a range, `at` places the bar's end. */
export function meter(title, value, width, color, at = value) {
  const pct = Math.max(3, Math.min(100, ((Number(at) - 30) / 69) * 100));
  return div({ width, alignItems: 'center', height: 31 }, [
    div({ width: at === value ? 108 : 126, fontSize: 15, color: QUIET }, title),
    bar(pct, 9, color),
    div({ width: at === value ? 38 : 64, justifyContent: 'flex-end', fontSize: 18, color: INK }, String(value)),
  ]);
}
