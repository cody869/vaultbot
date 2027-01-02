// prospectCard.js — the /prospect card, in the /player card's style.
//
//   front    photo, name, school, position, and three ratings a side as ranges
//   back     size, grade, rating ranges, college stats
//   report   strengths and weaknesses, once the gate opens them
//
// `p` is a row from draftProspects.js, already limited to what its class's
// scouting gate reveals. The card checks the gate again and shows, like the
// site's ProspectPage.jsx:
//   gate 0   name, school, position, class year
//   gate 1+  height, weight, age, and rating ranges that narrow with the gate
//   gate 2+  archetype and college stats
//   gate 3+  grade, overall rank, projected round, bust risk, strengths and weaknesses
//
// A rating only ever appears as attrDisplay()'s range. Row values are the
// Vault's masked estimates, but don't print, measure or sort by one anyway.
// The trim is always white: a dev trait colour would give the trait away.

import sharp from 'sharp';
import { loadLogoDataUri } from './cardKit.js';
import { getCollegeLogoUrl, getCollegeColor } from './d1Teams.js';
import { attrDisplay } from './prospectGateDisplay.js';
import { routeUrl } from './embeds.js';
import { mix, widthOf } from './svgKit.js';
import { NAMES, facts, text, fitted, label, small, slab, stadium, badgeLogo, wedge, corner, panel, plaque, tab, strip, foilLine, sheet, toJpeg } from './collectorCard.js';

// Raw Madden positions -> the group the app shows (src/lib/draftShow.js).
const POSITION_GROUP = {
  QB: 'QB',
  HB: 'RB', RB: 'RB', FB: 'RB',
  WR: 'WR',
  TE: 'TE',
  LT: 'OT', RT: 'OT', OT: 'OT', T: 'OT',
  LG: 'IOL', RG: 'IOL', G: 'IOL', OG: 'IOL', C: 'IOL', IOL: 'IOL',
  LE: 'EDGE', RE: 'EDGE', DE: 'EDGE', LEDGE: 'EDGE', REDGE: 'EDGE', EDGE: 'EDGE',
  DT: 'DL', NT: 'DL', DL: 'DL',
  MIKE: 'LB', SAM: 'LB', WILL: 'LB', MLB: 'LB', LOLB: 'LB', ROLB: 'LB', OLB: 'LB', ILB: 'LB', LB: 'LB',
  CB: 'CB',
  FS: 'S', SS: 'S', S: 'S',
  K: 'K', P: 'P',
};

export function positionGroup(pos) {
  const p = String(pos || '').trim().toUpperCase();
  return POSITION_GROUP[p] || p || '?';
}

// --- ratings ----------------------------------------------------------------

const TITLE = { QB: 'Quarterback', RB: 'Running back', WR: 'Receiver', TE: 'Tight end', OT: 'Blocking', IOL: 'Blocking', EDGE: 'Edge rusher', DL: 'Defensive line', LB: 'Linebacker', CB: 'Cornerback', S: 'Safety', K: 'Kicking', P: 'Kicking' };
const nameOf = (f) => (f === 'kickReturn' ? ['Kick return'] : NAMES[f] ?? [f]);
const PHYSICAL_KEYS = ['spd', 'acc', 'agi', 'changeOfDir', 'str', 'jmp', 'awa', 'sta'];

// The ratings that define each position group (keyed by positionGroup()).
const POSITION_KEYS = {
  QB: ['throwPower', 'shortAcc', 'midAcc', 'deepAcc', 'throwOnRun', 'playAction', 'underPressure', 'breakSack'],
  RB: ['carry', 'ballCarryVision', 'breakTackle', 'jukeMove', 'spinMove', 'trucking', 'stiffArm', 'catch'],
  WR: ['catch', 'specCatch', 'catchInTraffic', 'release', 'shortRouteRun', 'medRouteRun', 'deepRouteRun', 'kickReturn'],
  TE: ['catch', 'catchInTraffic', 'specCatch', 'shortRouteRun', 'medRouteRun', 'runBlock', 'passBlock', 'impactBlock'],
  OT: ['passBlock', 'passBlockPwr', 'passBlockFin', 'runBlock', 'runBlockPwr', 'runBlockFin', 'impactBlock', 'leadBlock'],
  IOL: ['runBlock', 'runBlockPwr', 'runBlockFin', 'passBlock', 'passBlockPwr', 'passBlockFin', 'impactBlock', 'leadBlock'],
  EDGE: ['powerMoves', 'finesseMoves', 'blockShed', 'pursuit', 'tackle', 'hitPower', 'playRecog'],
  DL: ['blockShed', 'powerMoves', 'finesseMoves', 'tackle', 'hitPower', 'pursuit', 'playRecog'],
  LB: ['tackle', 'hitPower', 'pursuit', 'playRecog', 'blockShed', 'zoneCoverage', 'manCoverage'],
  CB: ['manCoverage', 'zoneCoverage', 'press', 'playRecog', 'catch', 'tackle'],
  S: ['zoneCoverage', 'manCoverage', 'playRecog', 'tackle', 'hitPower', 'pursuit', 'press'],
  K: ['kickPower', 'kickAcc'],
  P: ['kickPower', 'kickAcc'],
};

// The front's ratings on the right.
const ATHLETIC = ['spd', 'acc', 'agi'];

const GATE = [
  { name: 'No Intel' },
  { name: 'First Look' },
  { name: 'Film Study' },
  { name: 'Advanced Scouting' },
  { name: 'Full Dossier' },
];
const PHOTO = 1480; // the front draws it 740 wide, at 2x

/** Photos on the Vault are saved as site paths ("/players/vault/x.webp"). */
export const photoUrl = (src) => (!src ? null : /^https?:/.test(src) ? src : src.startsWith('/') ? routeUrl(src) : null);

/** Cut-out trimmed of empty space, so every prospect stands at the same height. */
async function loadPhoto(p) {
  for (const src of [p.headshot_url, p.portrait_url].map(photoUrl).filter(Boolean)) {
    try {
      const uri = await loadLogoDataUri(src);
      const png = await sharp(Buffer.from(uri.split(',')[1], 'base64')).trim()
        .resize(PHOTO, PHOTO, { fit: 'contain', position: 'south', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      return `data:image/png;base64,${png.toString('base64')}`;
    } catch {
      /* try the next source */
    }
  }
  return null;
}

const words = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);
const level = (gate) => ([1, 2, 3, 4].includes(Number(gate)) ? Number(gate) : 0);

/** The sides this prospect's card has, in the order the buttons go through them. */
export const prospectSides = (p, gate) => ['front', level(gate) >= 1 ? 'back' : null,
  level(gate) >= 3 && (words(p.strengths).length || words(p.weaknesses).length) ? 'report' : null].filter(Boolean);

/** Colours and lettering, in the shape facts() gives a player's. */
function look(p, pos, gate, logo) {
  const school = p.college ? `#${String(getCollegeColor(p.college)).replace('#', '')}` : '#565B66';
  const bright = [0.299, 0.587, 0.114].reduce((n, k, i) => n + k * parseInt(school.slice(1 + i * 2, 3 + i * 2), 16), 0) / 255;
  // Navy and black schools need lifting to show on a dark card.
  const team = bright < 0.25 ? mix(school, '#FFFFFF', (0.25 - bright) * 1.1) : school;
  return { ...facts({ player_fullName: p.player_fullName }, null), logo, team, dark: mix(team, '#03070A', 0.8), teamName: p.college || 'School not listed', trim: '#FFFFFF', soft: '#FFFFFF', foil: null, pos, badge: GATE[gate].name };
}

const range = (p, f, gate) => attrDisplay(Number(p[f]), gate, f).split('-').map(Number);

function bars(p, c, gate, title, fields, x, step) {
  return `${label(title, x, 396, 25, '#FFFFFF', 3, 310, 'start')}${foilLine(`M${x} 408h310`, 4)}${fields.map((f, i) => {
    const [lo, hi] = range(p, f, gate), y = 446 + i * step, at = (v) => x + ((v - 40) / 59) * 310;
    return `${text(nameOf(f)[0], x, y, 26, small(600, '#FFFFFF', 'start'))}${text(`${lo}–${hi}`, x + 310, y + 1, 31, { anchor: 'end' })}
      <rect x="${x}" y="${y + 10}" width="310" height="7" opacity=".6"/><rect x="${at(lo)}" y="${y + 10}" width="${at(hi) - at(lo)}" height="7" fill="${mix(c.team, '#FFFFFF', 0.25)}"/>`;
  }).join('')}`;
}

/** Text in lines of at most `room`, drawn 27 high. */
function wrap(s, room) {
  const lines = [''];
  for (const word of String(s).trim().split(/\s+/)) {
    const next = lines.at(-1) ? `${lines.at(-1)} ${word}` : word;
    if (lines.at(-1) && widthOf(text(next, 100, 200, 27, small(600, '#FFFFFF', 'start'))) > room) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  return lines;
}

/** The card as SVG, so tests can read every word on it. */
export async function prospectSvg(p, gate, side = 'front') {
  gate = level(gate);
  if (!prospectSides(p, gate).includes(side)) side = 'front';
  const pos = positionGroup(p.player_position), logoUrl = p.college ? getCollegeLogoUrl(p.college) : null;
  const [logo, photo] = await Promise.all([logoUrl ? loadLogoDataUri(logoUrl).catch(() => null) : null, side === 'front' ? loadPhoto(p) : null]);
  const c = look(p, pos, gate, logo);
  const has = (f) => p[f] != null && Number(p[f]) > 0, rated = gate >= 1 && !p.ratings_unavailable;
  const physical = rated ? PHYSICAL_KEYS.filter(has) : [], key = rated ? (POSITION_KEYS[pos] ?? []).filter(has) : [];
  const season = `Season ${p.draft_class_season ?? '—'}`;

  if (side === 'front') {
    const pairs = (fields) => fields.slice(0, 3).map((f) => [range(p, f, gate).join('–'), nameOf(f)[1] ?? nameOf(f)[0]]);
    const quick = ATHLETIC.filter((f) => physical.includes(f));
    return sheet(c, `${stadium(c)}<ellipse cx="375" cy="560" rx="400" ry="430" fill="url(#shade)"/>${photo ? `<image href="${photo}" x="5" y="76" width="740" height="740"/>` : `<g filter="url(#edge)">${badgeLogo(c, 145, 260, 460, 430)}</g>`}
      <rect width="750" height="1050" fill="url(#sky)"/><rect width="750" height="1050" fill="url(#floor)"/>${wedge(c, 0.92)}${corner(c, 42, pos, p.college_year || season)}${p.college_year ? text(season, 690, 236, 30, small(700, '#FFFFFF', 'end')) : ''}
      ${key.length && quick.length ? panel(c, pairs(key), (x) => x) + panel(c, pairs(quick), (x) => 750 - x) : ''}${plaque(c)}${tab(c)}`);
  }

  const open = (n, value) => (gate >= n ? value || '—' : 'Locked');
  const head = `${stadium(c)}<rect width="750" height="1050" fill="${c.dark}" opacity=".84"/>${wedge(c, 0.74)}${corner(c, 33, pos, p.college_year || season)}
    ${c.first ? label(c.first, 228, 86, 26, '#FFFFFF', 6, 290, 'start') : ''}${slab(c.last, 228, 150, 66, 290, { anchor: 'start' })}${label(c.teamName, 228, 184, 20, '#FFFFFF', 4, 300, 'start')}
    ${strip(c, 222, [['Age', p.age || '—'], ['Height', p.height || '—'], ['Weight', p.weight ? `${p.weight} lb` : '—'], ['Archetype', open(2, p.archetype)], [p.declaration_uncertain ? 'May not declare' : 'Draft class', season]])}
    ${strip(c, 292, [['Grade', open(3, p.overall_grade)], ['Overall rank', open(3, p.overall_rank && `#${p.overall_rank}`)], ['Projected', open(3, p.round_projection)], ['Bust risk', open(3, p.bust_risk)]])}`;

  if (side === 'report') {
    let y = 408;
    return sheet(c, `${head}${[['Strengths', words(p.strengths)], ['Weaknesses', words(p.weaknesses)]].map(([title, items]) => {
      if (!items.length) return '';
      const top = `${label(title, 46, y, 25, '#FFFFFF', 3, 400, 'start')}${foilLine(`M46 ${y + 12}h658`, 4)}`;
      y += 48;
      const list = items.slice(0, 4).map((item) => {
        const lines = wrap(item, 630).slice(0, 2), at = y;
        y += lines.length * 31 + 7;
        return `<rect x="46" y="${at - 15}" width="10" height="10" fill="${mix(c.team, '#FFFFFF', 0.25)}"/>${lines.map((t, i) => text(t, 72, at + i * 31, 27, small(600, '#FFFFFF', 'start'))).join('')}`;
      }).join('');
      y += 24;
      return top + list;
    }).join('')}${tab(c)}`);
  }

  const stats = gate >= 2 && Array.isArray(p.college_stats_by_season) ? p.college_stats_by_season.filter((r) => r?.stat_line).slice(-3) : [];
  const notes = stats.map((r, i) => `${text(r.season_number != null ? `Season ${r.season_number}` : r.college_year || 'College', 46, 886 + i * 36, 26, small(600, '#DDE2EA', 'start'))}${fitted(r.stat_line, 704, 886 + i * 36, 27, 510, small(700, '#FFFFFF', 'end'))}`).join('');
  const step = stats.length ? 46 : 57; // without stats the ratings spread down the card
  const empty = p.ratings_unavailable ? 'Rating ranges are on the Vault.' : 'No ratings on file yet.';
  return sheet(c, `${head}${key.length ? bars(p, c, gate, TITLE[pos] ?? 'Skills', key, 46, step) : ''}${physical.length ? bars(p, c, gate, 'Physical', physical, key.length ? 394 : 46, step) : ''}
    ${key.length || physical.length ? '' : text(empty, 46, 440, 30, small(600, '#FFFFFF', 'start'))}
    ${stats.length ? label('College stats', 46, 846, 25, '#FFFFFF', 3, 400, 'start') + notes : ''}${tab(c)}`);
}

/**
 * @param {object} p     gate-safe prospect row (draftProspects.js)
 * @param {number} gate  0-4, the class's scouting gate
 * @param {string} side  one of prospectSides()
 * @returns {Promise<Buffer>} JPEG, 1500×2100
 */
export const renderProspectCard = async (p, gate, side = 'front') => toJpeg(await prospectSvg(p, gate, side), 1500);
