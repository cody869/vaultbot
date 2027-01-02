// stage.js — the foil look shared by the wide cards.
//
// Each card is cracked-ice foil over team colour inside a metallic frame. On a
// player's card the foil is tinted by dev trait: red for X-Factor, gold for
// Superstar, silver for Star, bronze for everyone else. Teams and prospects get
// foil in their own colour. A prospect's dev trait is never shown before the
// draft, so their card must not take a dev trait tint.
//
// A card is a stack of layers: the foil, an optional layer that sits behind the
// players (a headline), the players with a glow and a shadow, film grain, then
// the words. renderStage() draws the words first, because their height decides
// the size of everything else.

import { fileURLToPath } from 'url';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { div, parseHex, toHex, visibleAccent, mix as mixRgb } from './heroCard.js';
import { WIDE, PAD, INK, loadFonts, devTrait, wide, quiet } from './wideCard.js';

const FONT_FILE = fileURLToPath(new URL('./fonts/Archivo-Wide-Black.ttf', import.meta.url));
const mix = (a, b, t) => toHex(mixRgb(parseHex(a), parseHex(b), t));

/** Raised lettering for big names, and a softer shadow for small text on colour. */
export const RAISED = { textShadow: '0 4px 0 rgba(0,0,0,0.35), 0 10px 22px rgba(0,0,0,0.55)' };
export const SHADED = { textShadow: '0 2px 8px rgba(0,0,0,0.7)' };
/** A raised panel that catches the light along its top edge. */
export const GLASS = {
  background: 'linear-gradient(180deg,rgba(255,255,255,0.10),rgba(255,255,255,0.03))',
  borderTop: '1px solid rgba(255,255,255,0.2)',
  boxShadow: '0 6px 14px rgba(0,0,0,0.45)',
};

// --- colour ----------------------------------------------------------------

const channel = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
/** Contrast ratio of white text on a colour. */
export function whiteOn(hex) {
  const [r, g, b] = parseHex(hex).map(channel);
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

/** How a team colour behaves under the lights. Words are always white, so light colours are dimmed behind them. */
export function lit(look) {
  let wall = look.field;
  for (let i = 0; i < 20 && whiteOn(wall) < 3.2; i++) wall = mix(wall, '#000000', 0.08);
  const dim = wall !== look.field;
  return {
    hot: dim ? mix(look.field, '#FFFFFF', 0.12) : mix(look.field, look.bright, 0.5),
    wall: dim ? wall : mix(look.field, look.bright, 0.12),
    edge: mix(wall, '#000000', 0.64),
    glow: mix(look.bright, '#FFFFFF', 0.15),
    accent: look.second ? toHex(visibleAccent(parseHex(look.second), 0.45)) : mix(look.bright, '#FFFFFF', 0.35),
  };
}

// --- foil --------------------------------------------------------------------

// `metal` runs dark and light the way a bent sheet does; `ice` tints the shards.
const FOILS = {
  'X-Factor': {
    metal: ['#FFC9BE', '#FF4A3D', '#7A0F14', '#FF7A66', '#FFE3DC', '#D9251C', '#5A0A12', '#FF6A57', '#FFD2C8'],
    ice: ['#FF3B2F', '#FF6A4A', '#FFB0A0', '#FF2B55', '#B3121C', '#FF8A6B'], glow: '#FF5A48', bar: '#FF5A4A',
  },
  Superstar: {
    metal: ['#FFF3C4', '#F2BE3A', '#7A5208', '#FFD766', '#FFFBE6', '#DBA11F', '#5E3F06', '#FFCB4D', '#FFF0B8'],
    ice: ['#FFC933', '#FFE38A', '#FFF4CC', '#E0A21A', '#B87A0A', '#FFD45C'], glow: '#FFCB4D', bar: '#F5C33F',
  },
  Star: {
    metal: ['#FFFFFF', '#B9C2CE', '#4E5866', '#DDE4EC', '#FFFFFF', '#98A3B2', '#3E4754', '#CBD3DE', '#F6F9FC'],
    ice: ['#C6D0DD', '#EEF3F8', '#FFFFFF', '#9FB0C6', '#7D8CA1', '#DCE5EF'], glow: '#D5DEEA', bar: '#C5CEDA',
  },
  Normal: {
    metal: ['#F3C9A4', '#B8713C', '#4F2A12', '#D8935C', '#FBE0C8', '#9A5828', '#40210D', '#C9824C', '#EDBE97'],
    ice: ['#B96F3A', '#DB9A68', '#F0C6A2', '#8A4B20', '#6E3A18', '#CC8450'], glow: '#CE8A55', bar: '#C98450',
  },
};
/** Foil for a player, from their dev trait. Anything else is bronze. */
export const playerFoil = (raw) => FOILS[devTrait(raw)?.label ?? 'Normal'];
/** Foil in a team's or school's own colour. */
export function teamFoil(look) {
  const c = look.bright, hi = mix(c, '#FFFFFF', 0.7), lo = mix(c, '#000000', 0.62);
  return {
    metal: [hi, c, lo, mix(c, '#FFFFFF', 0.35), mix(c, '#FFFFFF', 0.88), c, lo, mix(c, '#FFFFFF', 0.25), hi],
    ice: [c, mix(c, '#FFFFFF', 0.4), hi, mix(c, '#000000', 0.25), lit(look).accent, mix(c, '#FFFFFF', 0.2)], glow: lit(look).glow, bar: c,
  };
}
export const SILVER = FOILS.Star;
export const GOLD = FOILS.Superstar;

/** Cracked ice: overlapping see-through shards with bright edges, the same every time. */
export function shards(x0, x1, height, ice, strength = 1) {
  let s = 11, out = '';
  const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0, n = Math.round(((x1 - x0) * height) / 4200); i < n; i++) {
    const x = x0 + next() * (x1 - x0), y = next() * height, a = next() * 6.28, r = 45 + next() * 130;
    const at = [0, 2.2 + next() * 0.7, 4 + next() * 0.8].map((t) => `${(x + Math.cos(a + t) * r).toFixed(0)},${(y + Math.sin(a + t) * r).toFixed(0)}`).join(' ');
    out += `<polygon points="${at}" fill="${ice[i % ice.length]}" opacity="${((0.08 + next() * 0.26) * strength).toFixed(2)}" stroke="#fff" stroke-opacity=".4" stroke-width=".8"/>`;
  }
  return out;
}

const metal = (id, foil, W, H) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="${H}">${foil.metal.map((c, i) => `<stop offset="${i / 8}" stop-color="${c}"/>`).join('')}</linearGradient>`;

const DEFS = `<filter id="soft"><feGaussianBlur stdDeviation="6"/></filter><filter id="wide" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="40"/></filter>
<linearGradient id="body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1D1E24"/><stop offset="1" stop-color="#0C0C0F"/></linearGradient>
<linearGradient id="sheen" x1="0" y1="0" x2="1" y2=".4"><stop offset=".42" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".26"/><stop offset=".56" stop-color="#fff" stop-opacity="0"/></linearGradient>`;

/**
 * A foil wall `height` tall over the charcoal body.
 * @param areas  [{ look, foil, from, to, light, slant }] — x range of each side, and where its colour
 *   is brightest. `slant` leans the inner edge.
 */
export function wallScene({ height, areas, number = null }) {
  return (W, H) => `<rect width="${W}" height="${H}" fill="url(#body)"/>${areas.map((a, i) => {
    const c = lit(a.look), s = a.slant ?? 0, l = a.from === 0, r = a.to === W, w = a.to - a.from;
    const poly = `${a.from + (l ? 0 : s)},0 ${a.to + (r ? 0 : s)},0 ${a.to - (r ? 0 : s)},${height} ${a.from - (l ? 0 : s)},${height}`;
    return `<defs>${metal(`m${i}`, a.foil, W, height)}<radialGradient id="w${i}" gradientUnits="userSpaceOnUse" cx="${a.light}" cy="${height * 0.4}" r="${Math.max(w, height) * 0.9}"><stop offset="0" stop-color="${c.hot}" stop-opacity=".42"/><stop offset=".5" stop-color="${c.wall}" stop-opacity=".62"/><stop offset="1" stop-color="${c.edge}" stop-opacity=".82"/></radialGradient><clipPath id="c${i}"><polygon points="${poly}"/></clipPath></defs>
      <g clip-path="url(#c${i})"><rect width="${W}" height="${height}" fill="${c.wall}"/>${shards(a.from - s, a.to + s, height, a.foil.ice)}<rect width="${W}" height="${height}" fill="url(#w${i})"/>${number != null ? numeral(number, W, height) : ''}<rect x="${a.from}" width="${w}" height="${height}" fill="url(#sheen)"/></g>`;
  }).join('')}`;
}

const numeral = (n, W, height) => {
  const at = `x="${W - 2}" y="${height - 22}" text-anchor="end" font-family="Archivo" font-weight="900" font-size="342" letter-spacing="-12"`;
  return `<text ${at} transform="translate(6 9)" fill="#000" opacity=".4" filter="url(#soft)">${n}</text><text ${at} fill="url(#m0)" opacity=".24">${n}</text><text ${at} fill="none" stroke="url(#m0)" stroke-width="2.5" opacity=".8">${n}</text>`;
};

/** The metallic frame round the whole card, half in each foil when there are two. */
export const frame = (foils) => (W, H) => foils.map((f, i) => {
  const x = (W / foils.length) * i, w = W / foils.length;
  return `<defs>${metal(`f${i}`, f, W, H)}<clipPath id="e${i}"><rect x="${x}" width="${w}" height="${H}"/></clipPath></defs><g clip-path="url(#e${i})" fill="none"><rect x="7" y="7" width="${W - 14}" height="${H - 14}" stroke="#000" stroke-opacity=".6" stroke-width="8"/><rect x="4" y="4" width="${W - 8}" height="${H - 8}" stroke="url(#f${i})" stroke-width="8"/><rect x="8.5" y="8.5" width="${W - 17}" height="${H - 17}" stroke="#fff" stroke-opacity=".4"/></g>`;
}).join('');

/** Darkens the foot of the wall for names, drops the wall's shadow on the body, lights the line between two sides, and adds the frame. */
export function wallFront({ height, foils, foot = 0, top = 0, seam = null }) {
  return (W, H) => `<defs><linearGradient id="q" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050507" stop-opacity="${top}"/><stop offset=".28" stop-color="#050507" stop-opacity="0"/><stop offset=".5" stop-color="#050507" stop-opacity="0"/><stop offset="1" stop-color="#050507" stop-opacity="${foot}"/></linearGradient><linearGradient id="cast" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".6"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient><filter id="seam" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${height}"><feGaussianBlur stdDeviation="9"/></filter><clipPath id="up"><rect width="${W}" height="${height}"/></clipPath></defs>
    <rect width="${W}" height="${height}" fill="url(#q)"/>${seam ? `<g clip-path="url(#up)" stroke="#fff"><path d="${seam}" stroke-width="12" filter="url(#seam)" opacity=".8"/><path d="${seam}" stroke-width="3"/></g>` : ''}
    <rect y="${height}" width="${W}" height="55" fill="url(#cast)"/>${frame(foils)(W, H)}${foils.map((f, i) => `<rect x="${(W / foils.length) * i}" y="${height - 4}" width="${W / foils.length}" height="4" fill="url(#f${i})"/>`).join('')}`;
}

/** A stat on its own raised tile. */
export const statTile = (title, value, last = false) => div({ ...GLASS, flexDirection: 'column', flex: 1, padding: '13px 14px', marginRight: last ? 0 : 10 }, [
  wide(value, 20), quiet(title, { fontSize: 13, marginTop: 7 }),
]);
export const statTiles = (pairs) => div({ padding: `20px ${PAD}px 0` }, pairs.map(([t, v], i) => statTile(t, v, i === pairs.length - 1)));

// --- layers ------------------------------------------------------------------

const rasterize = (w, h, body) => new Resvg(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs>${DEFS}</defs>${body}</svg>`,
  { fitTo: { mode: 'width', value: w * 2 }, font: { fontFiles: [FONT_FILE], loadSystemFonts: false } },
).render().asPng();

async function words(children, width, height) {
  const tree = div({ width, ...(height ? { height, position: 'relative' } : {}), flexDirection: 'column', fontFamily: 'Sans', color: INK }, children);
  const svg = await satori(tree, { width, ...(height ? { height } : {}), fonts: loadFonts() });
  return new Resvg(svg, { fitTo: { mode: 'width', value: width * 2 } }).render().asPng();
}

sharp.cache(false); // no picture is drawn twice, so keeping them only costs memory

const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
const SPREAD = 160; // room around a cut-out for its glow

/**
 * A cut-out standing in the light: glow, shadow, then the photo lit from the left.
 * @param f { photo, x, y, size, glow, side, fade, logo } in card px. `side` is the way the
 *   shadow falls (1 right, -1 left); `logo` keeps the picture's own colours.
 */
async function figure({ photo, x, y, size, glow, side = 1, fade = 0.15, logo = false }) {
  const S = Math.round(size * 2), left = Math.round(x * 2), top = Math.round(y * 2);
  const src = await sharp(Buffer.from(photo.split(',')[1], 'base64')).resize(S, S, { fit: 'contain', position: logo ? 'centre' : 'south', background: CLEAR }).ensureAlpha().png().toBuffer();
  const mask = await sharp(src).extractChannel(3).raw().toBuffer();
  // Clear stray edge pixels, and soften shoulders the photo cuts off.
  const ramp = logo ? 1 : 44;
  for (let j = 0; j < S; j++) {
    for (let i = 0; i < S; i++) {
      const k = j * S + i;
      if (j < 4 || mask[k] < 14) mask[k] = 0;
      else if (i < ramp || i >= S - ramp) mask[k] = Math.round((mask[k] * Math.min(i, S - 1 - i)) / ramp);
    }
  }
  const raw = (n) => ({ raw: { width: n, height: n, channels: 1 } });
  const halo = async (color, blur, strength) => {
    const n = S + SPREAD * 2, [r, g, b] = parseHex(color);
    const alpha = await sharp(mask, raw(S)).extend({ top: SPREAD, bottom: SPREAD, left: SPREAD, right: SPREAD, background: '#000' }).blur(blur).linear(strength, 0).extractChannel(0).raw().toBuffer();
    return sharp({ create: { width: n, height: n, channels: 3, background: { r, g, b } } }).joinChannel(alpha, raw(n)).png().toBuffer();
  };
  const shade = logo ? [] : [
    { input: rasterize(size, size, `<defs><linearGradient id="k" x1="0" y1="0" x2="1" y2=".55"><stop offset="0" stop-color="#fff" stop-opacity=".3"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#k)"/>`), blend: 'soft-light' },
    { input: rasterize(size, size, `<defs><linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="${1 - fade}" stop-color="#08080A" stop-opacity="0"/><stop offset="1" stop-color="#08080A" stop-opacity=".82"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#k)"/>`) },
  ];
  const [halo1, halo2, flat] = await Promise.all([halo(glow, 34, logo ? 0.6 : 1.1), halo('#000000', 16, 0.55), sharp(src).composite(shade).removeAlpha().png().toBuffer()]);
  return [
    { input: halo1, left: left - SPREAD, top: top - SPREAD },
    { input: halo2, left: left - SPREAD + 26 * side, top: top - SPREAD + 14 },
    { input: await sharp(flat).joinChannel(mask, raw(S)).png().toBuffer(), left, top },
  ];
}

let grainTile = null;
function grain() {
  if (grainTile) return grainTile;
  const n = 512, b = Buffer.alloc(n * n * 4);
  let s = 7;
  for (let i = 0; i < n * n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const v = (s >> 16) & 255;
    b.fill(v > 127 ? 255 : 0, i * 4, i * 4 + 3);
    b[i * 4 + 3] = Math.abs(v - 127) * 0.11;
  }
  return (grainTile = sharp(b, { raw: { width: n, height: n, channels: 4 } }).png().toBuffer());
}

/** Cuts a layer to the canvas; sharp refuses one that hangs off it. */
async function clip({ input, left, top }, W, bottom) {
  const m = await sharp(input).metadata();
  const dx = Math.max(0, -left), dy = Math.max(0, -top), x = Math.max(0, left), y = Math.max(0, top);
  const width = Math.min(m.width - dx, W - x), height = Math.min(m.height - dy, bottom - y);
  return width > 0 && height > 0 ? { input: await sharp(input).extract({ left: dx, top: dy, width, height }).png().toBuffer(), left: x, top: y } : null;
}

/**
 * @param children  the card's words, laid out top to bottom
 * @param scene     (w, h) => SVG for the background
 * @param front     (w, h) => SVG drawn over the players
 * @param behind    satori children drawn behind the players, absolutely placed
 * @param figures   see figure(); `floor` is where they are cut off
 * @returns {Promise<Buffer>} JPEG. The grain makes a PNG several times larger.
 */
let line = Promise.resolve();
/** One card at a time: each holds large images while it is drawn. */
export function renderStage(...args) {
  const drawn = line.then(() => drawStage(...args));
  line = drawn.catch(() => {});
  return drawn;
}

async function drawStage(children, { width = WIDE, scene, front = null, behind = null, figures = [], floor = null }) {
  const text = await words(children, width);
  const meta = await sharp(text).metadata(), W = meta.width, H = meta.height, w = width, h = H / 2;
  const standing = (await Promise.all(figures.filter((f) => f?.photo).map(figure))).flat();
  const layers = [
    behind ? { input: await words(behind, w, Math.ceil(h)), left: 0, top: 0 } : null,
    ...standing,
  ].filter(Boolean);
  const placed = (await Promise.all(layers.map((l) => clip(l, W, Math.min(H, (floor ?? h) * 2))))).filter(Boolean);
  const over = front ? await clip({ input: rasterize(w, Math.ceil(h), front(w, h)), left: 0, top: 0 }, W, H) : null;
  return sharp(await clip({ input: rasterize(w, Math.ceil(h), scene(w, h)), left: 0, top: 0 }, W, H).then((l) => l.input))
    .composite([...placed, over, { input: await grain(), tile: true, blend: 'overlay' }, { input: text }].filter(Boolean))
    .removeAlpha().jpeg({ quality: 91, chromaSubsampling: '4:4:4' }).toBuffer();
}

/** A player's figure, or the team's logo standing in when there is no photo. */
export const standIn = (photo, look, foil, box) => {
  const { glow } = foil;
  if (photo) return { photo, glow, ...box };
  const size = box.size * 0.66;
  return look.logo ? { photo: look.logo, glow, logo: true, size, x: box.x + (box.size - size) / 2, y: box.y + (box.size - size) * 0.15 } : null;
};
