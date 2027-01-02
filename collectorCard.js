// collectorCard.js — the two sides of the /player collector card, 750×1050 drawn at 2x.
//
//   front     the player's recap art, or their EA portrait in front of a drawn
//             stadium; overall, name, three position and three athletic ratings
//   back      bio, contract, more ratings, abilities
//
// They post side by side as one picture.
//
// The trim shows the dev trait: red foil for X-Factor, gold for Superstar,
// silver for Star, the team's own colour for everyone else. The layout is
// fixed, so this writes the SVG directly, as powerCard.js does.
//
// The pieces are exported for the graphics that match it; miniCard() is the
// small card they show players on.

import sharp from 'sharp';
import { loadLogoDataUri } from './cardKit.js';
import { normalizeAbbr, abbrFromName } from './emoji.js';
import { TEAMS } from './teamLogos.js';
import { fmtMoney, positionGroup } from './embeds.js';
import { SECOND, devTrait, loadPortrait, splitName, heightText, numberOf } from './wideCard.js';
import { getRecapArt } from './vault.js';
import { stadiumImage } from './stadium.js';
import { PANEL_COLORS, CONDENSED, mix, esc, widthOf, dataUri, draw, scoped } from './svgKit.js';

const W = 750, H = 1050;
const LABEL = 'Chakra Petch', SLAB = 'Graduate', WHITE = '#FFFFFF';

const TRAITS = {
  'X-Factor': { color: '#FF3A2E', soft: '#FFC4BA', foil: ['#FFB3A6', '#FF3A2E', '#B30F12', '#FF6A55'] },
  Superstar: { color: '#F9C23C', soft: '#F9C23C', foil: ['#FFF3C2', '#F9C23C', '#B57B0C', '#FFE08A'] },
  Star: { color: '#D5DFEA', soft: '#D5DFEA', foil: ['#FFFFFF', '#C3CEDB', '#7E8C9E', '#F2F6FA'] },
};
const RANKS = { Platinum: '#E5E7EB', Gold: '#F2C94C', Silver: '#C9D1DC', Bronze: '#E0A878' };

// Up to nine position ratings each; the back lists them in this order and the front takes the best three.
const SKILLS = {
  QB: ['Quarterback', 'throwPower', 'shortAcc', 'midAcc', 'deepAcc', 'throwOnRun', 'underPressure', 'playAction', 'breakSack', 'awa'],
  RB: ['Running back', 'carry', 'ballCarryVision', 'breakTackle', 'trucking', 'stiffArm', 'jukeMove', 'spinMove', 'catch', 'awa'],
  FB: ['Fullback', 'leadBlock', 'impactBlock', 'runBlock', 'carry', 'trucking', 'stiffArm', 'breakTackle', 'catch', 'awa'],
  WR: ['Receiver', 'catch', 'specCatch', 'catchInTraffic', 'release', 'shortRouteRun', 'medRouteRun', 'deepRouteRun', 'jukeMove', 'awa'],
  TE: ['Tight end', 'catch', 'specCatch', 'catchInTraffic', 'release', 'shortRouteRun', 'medRouteRun', 'passBlock', 'runBlock', 'awa'],
  OL: ['Blocking', 'passBlock', 'passBlockPwr', 'passBlockFin', 'runBlock', 'runBlockPwr', 'runBlockFin', 'impactBlock', 'leadBlock', 'awa'],
  DL: ['Defensive line', 'blockShed', 'powerMoves', 'finesseMoves', 'tackle', 'pursuit', 'hitPower', 'playRecog', 'awa'],
  LB: ['Linebacker', 'tackle', 'hitPower', 'pursuit', 'blockShed', 'powerMoves', 'manCoverage', 'zoneCoverage', 'playRecog', 'awa'],
  CB: ['Cornerback', 'manCoverage', 'zoneCoverage', 'press', 'playRecog', 'tackle', 'pursuit', 'hitPower', 'catch', 'awa'],
  S: ['Safety', 'zoneCoverage', 'manCoverage', 'press', 'playRecog', 'tackle', 'pursuit', 'hitPower', 'catch', 'awa'],
  K: ['Kicking', 'kickPower', 'kickAcc', 'awa'],
  other: ['Skills', 'awa', 'passBlock', 'runBlock', 'tackle', 'playRecog'],
};
const ATHLETIC = ['spd', 'acc', 'agi', 'changeOfDir'];
const PHYSICAL = [...ATHLETIC, 'str', 'jmp', 'sta', 'tgh', 'inj'];

// [name on the back, shorter name for the front's narrow panels]
export const NAMES = {
  spd: ['Speed'], acc: ['Acceleration', 'Accel.'], agi: ['Agility'], changeOfDir: ['Change of direction', 'Change dir.'], str: ['Strength'],
  jmp: ['Jumping'], sta: ['Stamina'], tgh: ['Toughness'], inj: ['Injury'], awa: ['Awareness'], playRecog: ['Play recognition', 'Play recog.'],
  throwPower: ['Throw power', 'Power'], shortAcc: ['Short accuracy', 'Short acc.'], midAcc: ['Medium accuracy', 'Mid acc.'], deepAcc: ['Deep accuracy', 'Deep acc.'],
  throwOnRun: ['Throw on the run', 'On the run'], underPressure: ['Under pressure', 'Pressure'], playAction: ['Play action'], breakSack: ['Break sack'],
  carry: ['Carrying'], ballCarryVision: ['Vision'], breakTackle: ['Break tackle', 'Break tkl.'], trucking: ['Trucking'], stiffArm: ['Stiff arm'],
  jukeMove: ['Juke move'], spinMove: ['Spin move'], catch: ['Catching'], specCatch: ['Spectacular catch', 'Spec. catch'], catchInTraffic: ['Catch in traffic', 'In traffic'],
  release: ['Release'], shortRouteRun: ['Short routes'], medRouteRun: ['Medium routes', 'Mid routes'], deepRouteRun: ['Deep routes'],
  passBlock: ['Pass block'], passBlockPwr: ['Pass block power', 'Pass power'], passBlockFin: ['Pass block finesse', 'Pass finesse'],
  runBlock: ['Run block'], runBlockPwr: ['Run block power', 'Run power'], runBlockFin: ['Run block finesse', 'Run finesse'],
  impactBlock: ['Impact block'], leadBlock: ['Lead block'], blockShed: ['Block shedding', 'Block shed'], powerMoves: ['Power moves'], finesseMoves: ['Finesse moves', 'Finesse'],
  tackle: ['Tackling'], pursuit: ['Pursuit'], hitPower: ['Hit power'], manCoverage: ['Man coverage', 'Man cov.'], zoneCoverage: ['Zone coverage', 'Zone cov.'],
  press: ['Press'], kickPower: ['Kick power'], kickAcc: ['Kick accuracy', 'Kick acc.'],
};

const light = (hex) => [0.299, 0.587, 0.114].reduce((n, k, i) => n + k * parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16), 0) / 255;
const apart = (a, b) => [1, 3, 5].reduce((n, i) => n + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);

/** Everything the drawing needs to know about one player. */
export function facts(p, team) {
  const abbr = [normalizeAbbr(team?.team_abbrName), abbrFromName(team?.team_name || ''), normalizeAbbr(p.team_abbrName), abbrFromName(p.team_name || '')].find((a) => TEAMS[a]) ?? null;
  const teamName = abbr ? TEAMS[abbr].fullName ?? (team?.team_name || p.team_name || TEAMS[abbr].name) : 'Free Agent';
  const color = PANEL_COLORS[abbr] ?? '#565B66', second = SECOND[abbr];
  const trait = devTrait(p.player_devTrait)?.label;
  // A second colour that is too dark, or too close to the first, would not show as trim.
  const own = second && light(second) > 0.25 && apart(second, color) > 130 ? second : WHITE;
  const [first, last] = splitName(p.player_fullName);
  const pos = String(p.player_position ?? '').toUpperCase(), skills = SKILLS[pos === 'FB' ? 'FB' : positionGroup(pos)] ?? SKILLS.other;
  const have = (keys) => keys.filter((k) => Number.isFinite(Number(p[k] ?? NaN)));
  return {
    p, abbr, teamName, color, dark: mix(color, '#03070A', 0.8), first, last, pos, number: numberOf(p),
    badge: trait ?? (abbr ? TEAMS[abbr].name : 'Free Agent'), ...(TRAITS[trait] ?? { color: own, soft: WHITE, foil: null }), team: color, trim: TRAITS[trait]?.color ?? own,
    skillTitle: skills[0], skills: have(skills.slice(1)), physical: have(PHYSICAL), athletic: have(ATHLETIC),
  };
}

// --- pieces ------------------------------------------------------------------

export const text = (s, x, y, size, { font = CONDENSED[800], weight = 800, fill = WHITE, anchor = 'middle', spacing = 0, extra = '' } = {}) =>
  `<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" font-stretch="${font.includes('Condensed') ? 'condensed' : 'normal'}" fill="${fill}" text-anchor="${anchor}" letter-spacing="${spacing}" ${extra}>${esc(s)}</text>`;
/** text() that is squeezed, then made smaller, when it would pass `room`. */
export function fitted(s, x, y, size, room, options = {}) {
  const k = Math.min(1, room / Math.max(1, widthOf(text(s, 2000, 300, size, options))));
  if (k === 1) return text(s, x, y, size, options);
  const squeeze = Math.max(0.74, k), scale = k / squeeze;
  return `<g transform="translate(${x} ${y - (size - size * scale) * 0.34}) scale(${k} ${scale})">${text(s, 0, 0, size, options)}</g>`;
}
export const label = (s, x, y, size, fill, spacing, room, anchor = 'middle') => fitted(String(s).toUpperCase(), x, y, size, room, { font: LABEL, weight: 700, fill, spacing, anchor });
export const small = (weight, fill, anchor = 'middle') => ({ font: CONDENSED[weight], weight, fill, anchor });

const stops = (colors) => colors.map((c, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${c}"/>`).join('');
const defs = (c) => {
  const foil = c.foil ?? [c.trim, c.trim];
  return `<defs><linearGradient id="foil" x1="0" y1="0" x2="1" y2="1">${stops(foil)}</linearGradient>
    <linearGradient id="trim" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="${H}">${stops([...foil, ...foil])}</linearGradient>
    <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset=".55" stop-color="${c.dark}" stop-opacity="0"/><stop offset=".8" stop-color="${c.dark}"/></linearGradient>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".25" stop-color="#000" stop-opacity="0"/></linearGradient>
    <linearGradient id="panel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.team}"/><stop offset="1" stop-color="${c.dark}"/></linearGradient>
    <filter id="edge" x="-20%" y="-20%" width="140%" height="140%"><feMorphology in="SourceAlpha" operator="dilate" radius="1"/><feGaussianBlur stdDeviation=".7"/>
      <feComponentTransfer result="o"><feFuncR type="linear" slope="0" intercept="1"/><feFuncG type="linear" slope="0" intercept="1"/><feFuncB type="linear" slope="0" intercept="1"/><feFuncA type="linear" slope=".7"/></feComponentTransfer>
      <feMerge><feMergeNode in="o"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <clipPath id="card"><path d="M56 26H694L724 56V994L694 1024H56L26 994V56Z"/></clipPath></defs>`;
};
export const foilLine = (d, width = 5) => `<path d="${d}" fill="none" stroke="url(#trim)" stroke-width="${width}"/>`;

/** The stadium in the team's colour, as detailed as its place needs (see stadiumImage). */
export const stadium = (c, big, exact) => stadiumImage(c.team, big, exact);
export const badgeLogo = (c, x, y, w, h) => `<image href="${c.logo ?? (c.abbr ? dataUri(`./logos/svg/${c.abbr}.svg`, 'svg+xml') : dataUri('./logos/XCFL.png', 'png'))}" x="${x}" y="${y}" width="${w}" height="${h}"/>`;
export const wedge = (c, k) => `<g transform="translate(26 26) scale(${k})"><path d="M0 0H282L240 42V60L60 240H42L0 282Z" fill="${c.team}"/><path d="M0 0H252L216 36V50L50 216H36L0 252Z" fill="${c.dark}"/>
  <path d="M262 0L224 38V54L54 224H38L0 262" fill="none" stroke="url(#foil)" stroke-width="5"/><g filter="url(#edge)">${badgeLogo(c, 20, 18, 128, 112)}</g></g>`;
/** The stadium filling a wider shape on another graphic: `width` from (x, y), starting `from` units down the scene. */
export const arena = (c, shape, x, y, width, from, dim, key) => scoped(`${defs(c)}<clipPath id="box"><path d="${shape}"/></clipPath><g clip-path="url(#box)">
  <g transform="translate(${x} ${y}) scale(${width / W}) translate(0 ${-from})">${stadium(c, width > 1000, false)}</g><path d="${shape}" fill="${c.dark}" opacity="${dim}"/></g>`, key);
/** A team's logo with the thin light edge that keeps dark ones visible. */
export const edgedLogo = (c, x, y, w, h, key) => scoped(`${defs(c)}<g filter="url(#edge)">${badgeLogo(c, x, y, w, h)}</g>`, key);
/** Big slab lettering, as on the name plate. */
export const slab = (s, x, y, size, room, options = {}) => fitted(String(s).toUpperCase(), x, y, size, room, { font: SLAB, weight: 400, extra: `stroke="${options.fill ?? WHITE}" stroke-width="${size * 0.05}"`, ...options });
/** Overall, position and number, top right. */
export const corner = (c, size = 42, main = c.p.player_ovr ?? '—', under = [c.pos, c.number && `#${c.number}`].filter(Boolean).join(' ') || '—') => `${text(main, 696, 128, 112, { anchor: 'end', extra: 'transform="skewX(-8) translate(16 0)"' })}
  ${text(under, 694, 172, size, { anchor: 'end', fill: c.soft, extra: 'transform="skewX(-8) translate(22 0)"' })}
  ${[0, 1, 2, 3, 4].map((i) => `<path d="M${598 + i * 20} 194l4 -7h11l-4 7z" fill="${i < 2 ? c.trim : WHITE}"/>`).join('')}`;
const hatch = (x, y, d) => [0, 1, 2].map((i) => `<path d="M${x + d * i * 15} ${y}l${d * (34 - i * 9)} ${-(58 - i * 16)}h${d * 7}l${-d * (34 - i * 9)} ${58 - i * 16}z" fill="url(#trim)" opacity="${0.95 - i * 0.17}"/>`).join('');

/** One side panel of three [value, name] pairs. `q` mirrors x for the right-hand one. */
export function panel(c, pairs, q) {
  const shape = `M${q(26)} 690L${q(132)} 796V1026`, closed = `${shape}H${q(26)}Z`, x = q(79);
  return `<path d="${closed}" fill="url(#panel)"/><path d="${closed}" fill="${c.dark}" opacity=".55"/>${foilLine(shape)}${pairs.map(([value, name], i) =>
    fitted(value, x, 838 + i * 66, 50, 96) + fitted(name, x, 858 + i * 66, 20, 94, small(700, c.soft))).join('')}`;
}

export function plaque(c) {
  const shape = `M132 872L178 826H225L259 792H491L525 826H572L618 872V984H132Z`;
  return `<path d="${shape}" fill="${c.dark}"/><path d="${shape}" fill="${c.team}" opacity=".22"/>${hatch(142, 980, 1)}${hatch(608, 980, -1)}${foilLine(shape)}
    ${c.first ? label(c.first, 379, 828, 29, c.soft, 9, 244) : ''}
    ${fitted(c.last.toUpperCase(), 375, 926, 112, 410, { font: SLAB, weight: 400, extra: 'stroke="#fff" stroke-width="5.5" stroke-linejoin="miter"' })}
    ${label(c.teamName, 378, 966, 23, c.soft, 6, 360)}`;
}

export function tab(c) {
  const half = Math.max(92, c.badge.length * 11.5 + 34);
  return `<path d="M${349 - half} 1026L${375 - half} 984H${375 + half}L${401 + half} 1026Z" fill="url(#foil)"/>${label(c.badge, 377, 1016, 29, '#0B0D10', 4, half * 2 - 20)}`;
}

export const sheet = (c, inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(c)}<rect width="${W}" height="${H}" fill="url(#trim)"/><rect x="9" y="9" width="${W - 18}" height="${H - 18}" rx="16"/>
  <g clip-path="url(#card)">${inner}</g>${foilLine('M54 20H696L730 54V996L696 1030H54L20 996V54Z')}</svg>`;

// --- the two sides -------------------------------------------------------------

const best = (c, keys) => [...keys].sort((a, b) => c.p[b] - c.p[a]).slice(0, 3).map((k) => [c.p[k], NAMES[k][1] ?? NAMES[k][0]]);

function front(c, { art, player }) {
  const scene = art ? `<rect width="${W}" height="${H}" fill="#04080a"/><image href="${art}" x="26" y="26" width="698" height="850"/>`
    : stadium(c) + (player
      // No picture at all: the jersey number, or the logo.
      ?? (c.number ? text(c.number, 375, 650, 430, { font: SLAB, weight: 400, fill: c.team, extra: 'stroke="#fff" stroke-width="16"' })
        : badgeLogo(c, 145, 260, 460, 430)));
  return sheet(c, `${scene}<rect width="${W}" height="${H}" fill="url(#sky)"/><rect width="${W}" height="${H}" fill="url(#floor)"/>${wedge(c, 0.92)}${corner(c)}
    ${panel(c, best(c, c.skills), (x) => x)}${panel(c, best(c, c.athletic), (x) => W - x)}${plaque(c)}${tab(c)}`);
}

export const strip = (c, y, items) => `<rect x="46" y="${y}" width="658" height="64" opacity=".55"/>${items.map(([name, value], i) => {
  const wide = 658 / items.length, x = 46 + wide * (i + 0.5);
  return fitted(value, x, y + 31, 28, wide - 12, small(700, WHITE)) + text(name, x, y + 54, 20, small(600, c.soft));
}).join('')}`;

const ratings = (c, title, keys, x) => `${label(title, x, 396, 25, c.soft, 3, 310, 'start')}${foilLine(`M${x} 408h310`, 4)}${keys.map((k, i) => {
  const value = Number(c.p[k]), y = 442 + i * 43, high = value >= 90;
  return `${text(NAMES[k][0], x, y, 25, small(600, WHITE, 'start'))}${text(value, x + 310, y + 1, 32, { anchor: 'end', fill: high ? c.soft : WHITE })}
    <rect x="${x}" y="${y + 9}" width="310" height="6" opacity=".6"/><rect x="${x}" y="${y + 9}" width="${Math.max(8, Math.min(1, (value - 20) / 79) * 310)}" height="6" fill="${high ? 'url(#foil)' : mix(c.team, WHITE, 0.2)}"/>`;
}).join('')}`;

/** Ability names in rows, outlined in the colour of their rank. */
function abilities(c) {
  const list = (Array.isArray(c.p.abilities) ? c.p.abilities : []).filter((a) => a?.title).slice(0, 8);
  if (!list.length) return text('No abilities', 46, 896, 25, small(600, WHITE, 'start'));
  const gap = 10, room = 658, chips = list.map((a) => ({ name: a.title, color: RANKS[a.rank] ?? WHITE, width: widthOf(text(a.title, 100, 200, 23, small(700, WHITE, 'start'))) + 30 }));
  const rows = [[]];
  let used = 0;
  for (const chip of chips) {
    if (used && used + chip.width > room) { rows.push([]); used = 0; }
    rows.at(-1).push({ ...chip, x: 46 + used });
    used += chip.width + gap;
  }
  const step = rows.length > 2 ? 34 : 42, tall = rows.length > 2 ? 30 : 34, size = rows.length > 2 ? 21 : 23;
  return rows.slice(0, 3).map((row, i) => row.map(({ name, color, width, x }) => {
    const y = 872 + i * step;
    return `<path d="M${x + 9} ${y}h${width - 9}v${tall - 9}l-9 9h${9 - width}v${9 - tall}z" fill="#000" fill-opacity=".5" stroke="${color}" stroke-width="2"/>${text(name, x + width / 2, y + tall * 0.73, size, small(700, color))}`;
  }).join('')).join('');
}

function back(c) {
  const { p } = c, years = p.player_yrsPro == null || p.player_yrsPro === '' ? NaN : Number(p.player_yrsPro);
  const left = p.player_contractYrsLeft, length = p.player_contractLength;
  return sheet(c, `${stadium(c)}<rect width="${W}" height="${H}" fill="${c.dark}" opacity=".84"/>${wedge(c, 0.74)}${corner(c, 33)}
    ${c.first ? label(c.first, 228, 86, 26, c.soft, 6, 320, 'start') : ''}
    ${fitted(c.last.toUpperCase(), 228, 150, 66, 316, { font: SLAB, weight: 400, anchor: 'start', extra: 'stroke="#fff" stroke-width="3.4"' })}
    ${label(c.teamName, 228, 184, 20, c.soft, 4, 305, 'start')}
    ${strip(c, 222, [['Age', p.player_age ?? '—'], ['Height', heightText(p.player_height)], ['Weight', p.player_weight ? `${p.player_weight} lb` : '—'], ['College', p.player_college || '—'],
    ['Season', Number.isNaN(years) ? '—' : years === 0 ? 'Rookie' : `Year ${years + 1}`]])}
    ${strip(c, 292, [['Years left', left != null ? (length != null ? `${left} of ${length}` : left) : '—'], ['Cap hit', fmtMoney(p.player_capHit)], ['Salary', fmtMoney(p.player_contractSalary)],
    ['Bonus', fmtMoney(p.player_contractBonus)], ['Savings', fmtMoney(p.player_capSavings)], ['Penalty', fmtMoney(p.player_capPenalty)]])}
    ${ratings(c, c.skillTitle, c.skills, 46)}${ratings(c, 'Physical', c.physical, 394)}
    ${label('Abilities', 46, 856, 25, c.soft, 3, 310, 'start')}${abilities(c)}${tab(c)}`);
}

// --- pictures --------------------------------------------------------------------

const uri = (buf, type) => `data:image/${type};base64,${buf.toString('base64')}`;

/** A cut-out figure, 740 wide with its top at `y`, with the team's colour glowing round its edge. */
export async function figure(c, src, y) {
  // The glow is soft, so it is made at a quarter of the size, which takes a tenth of the time.
  const size = 400, pad = 30, full = size + pad * 2, input = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
  const shape = await sharp(await sharp(input).resize(size, size, { fit: 'contain', background: '#00000000' }).ensureAlpha().extend({ top: pad, bottom: pad, left: pad, right: pad, background: '#00000000' }).png({ compressionLevel: 2 }).toBuffer()).extractChannel(3).raw().toBuffer();
  const halo = async (color, blur, strength) => {
    const soft = await sharp(shape, { raw: { width: full, height: full, channels: 1 } }).blur(blur).linear(strength, 0).extractChannel(0).raw().toBuffer();
    return { input: await sharp({ create: { width: full, height: full, channels: 3, background: color } }).joinChannel(soft, { raw: { width: full, height: full, channels: 1 } }).png({ compressionLevel: 2 }).toBuffer() };
  };
  const glow = await sharp({ create: { width: full, height: full, channels: 4, background: '#00000000' } }).composite([await halo(mix(c.team, WHITE, 0.15), 11, 0.95), await halo(mix(c.team, WHITE, 0.55), 2.8, 0.6)]).png({ compressionLevel: 2 }).toBuffer();
  const unit = 740 / size;
  return `<image href="${uri(glow, 'png')}" x="${5 - pad * unit}" y="${y - pad * unit}" width="${full * unit}" height="${full * unit}"/><image href="${src}" x="5" y="${y}" width="740" height="740"/>`;
}

// How far along a wide picture the card's part sits, 0 left to 1 right. The Vault's card art page (staging/CardCrop.jsx) uses the same number.
const RECAP_X = 0.78;
/** Recap art has the player right of the middle of a wide picture; the card keeps that part, or the part a commissioner chose. */
export async function cropArt(bytes) {
  const { width, height } = await sharp(bytes).metadata();
  const { x, y, zoom } = bytes.spot ?? { x: RECAP_X, y: 0.5, zoom: 1 }, shape = 698 / 850;
  const w = Math.max(1, Math.round(Math.min(width, height * shape) / zoom)), h = Math.max(1, Math.round(Math.min(height, width / shape) / zoom));
  return uri(await sharp(bytes).extract({ left: Math.round((width - w) * x), top: Math.round((height - h) * y), width: w, height: h }).resize(1396, 1700, { fit: 'cover' }).jpeg({ quality: 92 }).toBuffer(), 'jpeg');
}

/** True when the picture is one of EA's stand-ins for made-up players. */
function isCreated(p) {
  const id = Number(p.portraitId);
  // The second range holds real players too, so there it also takes a league draft class.
  return (id >= 3347 && id <= 4250) || (id >= 10300 && id <= 10360 && !!p.ea_draft_class);
}

/**
 * EA's uncropped portrait, scaled so the shoulders reach across the card. The
 * face-cropped one cuts some players off at the side. Null when EA has none.
 */
async function wholePortrait(id) {
  if (!id) return null;
  try {
    const source = await loadLogoDataUri(`https://ratings-images-prod.pulse.ea.com/madden-nfl-27/portraits/${encodeURIComponent(String(id).trim())}.png`);
    const { data, info } = await sharp(Buffer.from(source.slice(source.indexOf(',') + 1), 'base64')).trim().toBuffer({ resolveWithObject: true });
    const scale = Math.min(1440 / info.width, 1340 / info.height);
    const figure = await sharp(data).resize(Math.round(info.width * scale), Math.round(info.height * scale), { kernel: 'lanczos3' }).sharpen({ sigma: 1.2 }).png({ compressionLevel: 0 }).toBuffer();
    return uri(await sharp({ create: { width: 1480, height: 1480, channels: 4, background: '#00000000' } }).composite([{ input: figure, gravity: 'south' }]).png({ compressionLevel: 2 }).toBuffer(), 'png');
  } catch {
    return null;
  }
}

/**
 * The portrait, enlarged. Players made up for the league's draft classes all
 * wear the same plain white jersey, so theirs takes the team colour. A real
 * player's photo is never recoloured.
 */
export async function portrait(c) {
  if (!isCreated(c.p)) {
    const whole = await wholePortrait(c.p.portraitId);
    if (whole) return whole;
  }
  const source = await loadPortrait(c.p.portraitId);
  if (!source) return null;
  const big = sharp(Buffer.from(source.slice(source.indexOf(',') + 1), 'base64')).resize(1024, 1024, { kernel: 'lanczos3', fit: 'contain', background: '#00000000' }).ensureAlpha();
  if (!isCreated(c.p) || !c.abbr) return uri(await big.sharpen({ sigma: 1.2 }).png({ compressionLevel: 2 }).toBuffer(), 'png');
  const { data, info } = await big.raw().toBuffer({ resolveWithObject: true });
  const tint = [1, 3, 5].map((i) => parseInt(c.team.slice(i, i + 2), 16)), size = info.width, from = Math.round(size * 0.66);
  for (let y = from; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4, high = Math.max(data[i], data[i + 1], data[i + 2]), low = Math.min(data[i], data[i + 1], data[i + 2]);
    // The collar shield keeps its own white.
    const side = Math.abs(x / size - 0.5), v = y / size;
    if (v > 0.867 && v < 0.934 && side < (v < 0.912 ? 0.029 : (0.029 * (0.938 - v)) / 0.026)) continue;
    const clamp = (n) => Math.max(0, Math.min(1, n));
    const amount = clamp((0.2 - (high ? (high - low) / high : 0)) / 0.08) * clamp((high - 85) / 50) * clamp((y - from) / (size * 0.03));
    if (!amount) continue;
    const shade = ((data[i] + data[i + 1] + data[i + 2]) / 765) ** 1.9 * 1.12;
    for (let q = 0; q < 3; q++) data[i + q] = Math.min(255, data[i + q] * (1 - amount) + (tint[q] * shade + Math.max(0, shade - 0.95) * 120) * amount);
  }
  return uri(await sharp(data, { raw: info }).sharpen({ sigma: 1.4 }).modulate({ brightness: 1.08 }).png({ compressionLevel: 2 }).toBuffer(), 'png');
}

const GAP = 40; // between the two sides, in drawn pixels

/**
 * Both sides of the card next to each other, with see-through corners and gap.
 * @param {object} p     Player row
 * @param {object} team  roster/team row (may be null)
 * @param {Buffer} art   the player's recap art, when there is some
 * @returns {Promise<Buffer>} WebP, 3040×2100
 */
export async function renderCollectorCard(p, team = null, art = null) {
  const c = facts(p, team), w = W * 2, h = H * 2;
  const scene = art ? await cropArt(art).catch((err) => console.error(`[CARD] recap art unusable: ${err.message}`)) : null;
  const corners = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" rx="44"/></svg>`);
  const side = async (svg, left) => {
    const out = draw(svg, w), raw = { width: out.width, height: out.height, channels: 4 };
    return { input: await sharp(out.pixels, { raw }).composite([{ input: corners, blend: 'dest-in' }]).raw().toBuffer(), raw, left, top: 0 };
  };
  const photo = scene ? null : await portrait(c);
  const sides = [await side(front(c, { art: scene, player: photo && await figure(c, photo, 76) }), 0), await side(back(c), w + GAP)];
  return sharp({ create: { width: w * 2 + GAP, height: h, channels: 4, background: '#00000000' } }).composite(sides).webp({ quality: 88, effort: 2 }).toBuffer();
}

/** Draws an SVG `width` pixels wide as a JPEG. */
export function toJpeg(svg, width) {
  const out = draw(svg, width);
  return sharp(out.pixels, { raw: { width: out.width, height: out.height, channels: 4 } }).flatten({ background: '#000' }).jpeg({ quality: 90 }).toBuffer();
}

// --- pieces for the other graphics ---------------------------------------------

const INK = '#07090C';
export const cut = (x, y, w, h, q) => `M${x + q} ${y}H${x + w - q}L${x + w} ${y + q}V${y + h - q}L${x + w - q} ${y + h}H${x + q}L${x} ${y + h - q}V${y + q}Z`;

/** The cut-corner frame, 1500 wide, its line running from one team's colour into the other's. */
export const page = (H, a, b, inner, width = 1500) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}">
  <defs><linearGradient id="rim" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${width}" y2="0"><stop offset=".47" stop-color="${a.trim}"/><stop offset=".53" stop-color="${b.trim}"/></linearGradient>
  <clipPath id="page"><path d="${cut(20, 20, width - 40, H - 40, 30)}"/></clipPath></defs><rect width="${width}" height="${H}"/>
  <g clip-path="url(#page)"><rect width="${width}" height="${H}" fill="${INK}"/>${inner}</g><path d="${cut(12, 12, width - 24, H - 24, 34)}" fill="none" stroke="url(#rim)" stroke-width="5"/></svg>`;

/** facts() for a team on its own. */
export function teamFacts(name) {
  const c = facts({}, { team_name: name });
  return c.abbr ? c : { ...c, teamName: name, badge: String(name).split(' ').pop() };
}

/** A cut-corner line of a list: a name, a quieter line under it, a short value at the right. */
export function ticket(x, y, w, h, color, main, { under = '', right = '' } = {}) {
  const side = right ? widthOf(text(right, 2000, 300, 30, small(700, WHITE))) + 14 : 0, size = Math.min(36, h * 0.6);
  return `<path d="M${x + 14} ${y}H${x + w}V${y + h - 14}L${x + w - 14} ${y + h}H${x}V${y + 14}Z" fill="#000" fill-opacity=".62" stroke="${color}" stroke-width="3"/>
    ${fitted(main, x + 18, y + (under ? h * 0.46 : h / 2 + size * 0.34), under ? 31 : size, w - 36 - side, small(800, WHITE, 'start'))}
    ${under ? fitted(under, x + 18, y + h * 0.83, 25, w - 36 - side, small(600, '#DDE2EA', 'start')) : ''}${right ? text(right, x + w - 16, y + h / 2 + 10, 30, small(700, WHITE, 'end')) : ''}`;
}

function miniFrame(c, x, y, w, key, figure, top) {
  const shape = 'M60 850L112 798H230L266 762H484L520 798H638L690 850V984H60Z';
  return `<g transform="translate(${x} ${y}) scale(${w / W})">${scoped(`${defs(c)}<path d="M52 13H699L737 51V999L699 1037H51L13 999V51Z"/>
    <g clip-path="url(#card)">${figure}<rect width="${W}" height="${H}" fill="url(#sky)"/><rect width="${W}" height="${H}" fill="url(#floor)"/>${wedge(c, 1.05)}${top}
    <path d="${shape}" fill="${c.dark}"/><path d="${shape}" fill="${c.team}" opacity=".22"/>${hatch(70, 980, 1)}${hatch(680, 980, -1)}${foilLine(shape, 6)}
    ${c.first ? label(c.first, 378, 808, 38, c.soft, 5, 236) : ''}${slab(c.last, 375, 942, 132, 560)}
    <path d="M196 1026L226 984H524L554 1026Z" fill="url(#foil)"/>${label(c.badge, 377, 1018, 34, '#0B0D10', 4, 270)}</g>${foilLine('M52 16H698L734 52V998L698 1034H52L16 998V52Z', 7)}`, key)}</g>`;
}

/**
 * A player as a small card, `w` wide with its top left at (x, y): overall, position, name, dev trait.
 * It shows the same recap art as /player, unless `art` is false. `key` keeps its ids apart from the other cards'.
 */
export async function miniCard(p, x, y, w, key, { team = null, art = true } = {}) {
  const c = facts(p, team), bytes = art ? await getRecapArt(p) : null;
  const scene = bytes ? await cropArt(bytes).catch(() => null) : null, photo = scene ? null : await portrait(c);
  // Shrunk to the size it is drawn at, which looks cleaner and draws much faster.
  const at = async (src, units) => uri(await sharp(Buffer.from(src.slice(src.indexOf(',') + 1), 'base64')).resize(Math.round((units / W) * w)).png({ compressionLevel: 2 }).toBuffer(), 'png');
  const back = scene ? `<rect width="${W}" height="${H}" fill="#04080a"/><image href="${await at(scene, 698)}" x="26" y="26" width="698" height="850"/>`
    : stadium(c, false) + (photo ? await figure(c, await at(photo, 740), 66) : badgeLogo(c, 175, 270, 400, 380));
  return miniFrame(c, x, y, w, key, back, `${text(p.player_ovr ?? '—', 696, 160, 150, { anchor: 'end', extra: 'transform="skewX(-8) translate(20 0)"' })}
    ${text(c.pos || '—', 694, 226, 64, { anchor: 'end', fill: c.soft, extra: 'transform="skewX(-8) translate(28 0)"' })}`);
}

/** The same card for a draft pick: its round, where the player would stand. */
export function pickCard({ round, first, last, badge }, team, x, y, w, key) {
  const c = { ...teamFacts(team), first, last, badge };
  return miniFrame(c, x, y, w, key, stadium(c, false) + (round ? slab(round, 375, 640, 330, 560) : badgeLogo(c, 175, 270, 400, 380)), '');
}
