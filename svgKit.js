// svgKit.js — what the cards that write their SVG directly share (/power and /player).

import fs from 'fs';
import { fileURLToPath } from 'url';
import { Resvg } from '@resvg/resvg-js';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const FONTS = ['Saira-SemiBold', 'SairaCondensed-SemiBold', 'SairaCondensed-Bold', 'SairaCondensed-ExtraBold', 'ChakraPetch-Bold', 'Graduate-Regular']
  .map((f) => here(`./fonts/${f}.ttf`));
const font = { fontFiles: FONTS, loadSystemFonts: false };

// Team colours that hold up as a panel on black; several official primaries are near black.
export const PANEL_COLORS = {
  ARI: '#97233F', ATL: '#A71930', BAL: '#3A2A9C', BUF: '#00338D', CAR: '#0085CA', CHI: '#C83803', CIN: '#FB4F14', CLE: '#FF3C00',
  DAL: '#1F4FB5', DEN: '#FB4F14', DET: '#0076B6', GB: '#2F6B4F', HOU: '#C41230', IND: '#1A5CA8', JAX: '#00808F', KC: '#E31837',
  LAC: '#0080C6', LAR: '#1B52C4', LV: '#7D8488', MIA: '#008E97', MIN: '#6A3BAF', NE: '#C60C30', NO: '#9C8554', NYG: '#2A4BB0',
  NYJ: '#1B7F58', PHI: '#0B7A84', PIT: '#C48A00', SEA: '#4C8F1C', SF: '#C8102E', TB: '#D50A0A', TEN: '#3F7FC0', WAS: '#8C2633',
};

/** `a` moved toward `b` by `t` (0 to 1). */
export const mix = (a, b, t) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Each condensed weight is a family of its own, by the name inside its font file.
export const CONDENSED = { 600: 'Saira Condensed SemiBold', 700: 'Saira Condensed Condensed', 800: 'Saira Condensed ExtraBold' };

/** Renames the ids inside a piece of SVG, so two teams' gradients can share one drawing. */
export const scoped = (svg, key) => svg.replace(/(url\(#|\bid=")(\w+)/g, `$1${key}-$2`);

const measured = new Map();
/** Drawn width of a piece of SVG text. */
export function widthOf(svg) {
  if (!measured.has(svg)) {
    if (measured.size > 500) measured.clear();
    measured.set(svg, new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="400">${svg}</svg>`, { font }).getBBox()?.width ?? 0);
  }
  return measured.get(svg);
}

const files = new Map();
/** A file in this folder as a data URI. */
export const dataUri = (path, type) => {
  if (!files.has(path)) files.set(path, `data:image/${type};base64,${fs.readFileSync(here(path)).toString('base64')}`);
  return files.get(path);
};

/**
 * Draws an SVG `width` pixels wide. Keep everything within two canvas heights of the edges:
 * resvg aborts the whole process, past any try/catch, when a see-through shape lies further out.
 * The result has .asPng(), .pixels (RGBA), .width and .height.
 */
export const draw = (svg, width) => new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { ...font, defaultFontFamily: 'Saira' } }).render();
