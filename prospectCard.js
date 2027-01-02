// prospectCard.js — the /prospect card.
//
// `p` is a row from draftProspects.js, already limited to what its class's
// scouting gate reveals. The card checks the gate again and shows, like the
// site's ProspectPage.jsx:
//   gate 0   name, school, position, class year
//   gate 1+  height, weight, age, and rating ranges that narrow with the gate
//   gate 2+  archetype and college stats
//   gate 3+  grade, overall rank, projected round, bust risk, strengths and weaknesses
//
// A rating only ever appears as attrDisplay()'s range, and its bar ends at the
// middle of that range. Row values are the Vault's masked estimates, but don't
// print or measure one anyway.

import { loadLogoDataUri } from './cardKit.js';
import sharp from 'sharp';
import { getCollegeLogoUrl, getCollegeColor } from './d1Teams.js';
import { attrDisplay } from './prospectGateDisplay.js';
import { routeUrl } from './embeds.js';
import { splitName } from './playerCard.js';
import {
  div, WIDE, PAD, INNER, INK, QUIET, LINE, colorLook, img, oneLine, wide, fitWide, quiet, heading, meter,
} from './wideCard.js';
import { renderStage, wallScene, wallFront, standIn, teamFoil, statTiles, RAISED, SHADED } from './stage.js';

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

const ATTR_LABELS = {
  spd: 'Speed', acc: 'Acceleration', agi: 'Agility', str: 'Strength', awa: 'Awareness',
  jmp: 'Jumping', sta: 'Stamina', tgh: 'Toughness', inj: 'Injury', changeOfDir: 'Change of Dir',
  throwPower: 'Throw Power', shortAcc: 'Short Acc', midAcc: 'Medium Acc', deepAcc: 'Deep Acc',
  throwOnRun: 'Throw on Run', playAction: 'Play Action', breakSack: 'Break Sack', underPressure: 'Under Pressure',
  carry: 'Carrying', spinMove: 'Spin Move', jukeMove: 'Juke Move', breakTackle: 'Break Tackle',
  ballCarryVision: 'BC Vision', trucking: 'Trucking', stiffArm: 'Stiff Arm',
  catch: 'Catching', specCatch: 'Spec Catch', release: 'Release', catchInTraffic: 'Catch in Traffic',
  shortRouteRun: 'Short Route', medRouteRun: 'Medium Route', deepRouteRun: 'Deep Route', kickReturn: 'Kick Return',
  passBlock: 'Pass Block', passBlockPwr: 'PB Power', passBlockFin: 'PB Finesse',
  runBlock: 'Run Block', runBlockPwr: 'RB Power', runBlockFin: 'RB Finesse', leadBlock: 'Lead Block', impactBlock: 'Impact Block',
  blockShed: 'Block Shedding', finesseMoves: 'Finesse Moves', powerMoves: 'Power Moves',
  manCoverage: 'Man Coverage', zoneCoverage: 'Zone Coverage', press: 'Press',
  tackle: 'Tackle', hitPower: 'Hit Power', pursuit: 'Pursuit', playRecog: 'Play Recognition',
  kickPower: 'Kick Power', kickAcc: 'Kick Accuracy',
};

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

const GATE = [
  { name: 'No Intel' },
  { name: 'First Look', range: 20 },
  { name: 'Film Study', range: 12 },
  { name: 'Advanced Scouting', range: 7 },
  { name: 'Full Dossier', range: 4 },
];
const NEXT = [
  'Size, age and rating ranges open at First Look.',
  'Archetype and college stats open at Film Study. Grade and rank open at Advanced Scouting.',
  'Grade, rank and scouting notes open at Advanced Scouting.',
];
const PHOTO = 320, HERO = 340;

/** Photos on the Vault are saved as site paths ("/players/vault/x.webp"). */
export const photoUrl = (src) => (!src ? null : /^https?:/.test(src) ? src : src.startsWith('/') ? routeUrl(src) : null);

/** Cut-out trimmed of empty space, so every prospect stands on the bottom edge. */
async function loadPhoto(p) {
  for (const src of [p.headshot_url, p.portrait_url].map(photoUrl).filter(Boolean)) {
    try {
      const uri = await loadLogoDataUri(src);
      const png = await sharp(Buffer.from(uri.split(',')[1], 'base64')).trim()
        .resize(PHOTO * 2, PHOTO * 2, { fit: 'contain', position: 'south', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
      return `data:image/png;base64,${png.toString('base64')}`;
    } catch {
      /* try the next source */
    }
  }
  return null;
}

function hero(p, logo, { pos, grade, rank, gate }) {
  const [first, last] = splitName(p.player_fullName);
  const textW = WIDE - PHOTO - PAD - 24;
  return div({ height: HERO, position: 'relative', color: '#FFFFFF' }, [
    div({ position: 'absolute', left: PHOTO + 24, top: 0, width: textW, height: HERO, flexDirection: 'column', justifyContent: 'space-between', padding: `${PAD}px 0` }, [
      div({ alignItems: 'center' }, [
        logo ? img(logo, 38, 38, { marginRight: 12 }) : null,
        oneLine([p.college, pos, p.college_year].filter(Boolean).join('  ·  '), textW - 50, { fontSize: 18, ...SHADED }),
      ].filter(Boolean)),
      div({ flexDirection: 'column' }, [
        first ? div({ fontSize: 26, marginBottom: 4, ...SHADED }, first) : null,
        wide(last.toUpperCase(), fitWide(last.toUpperCase(), textW, 62), RAISED),
      ].filter(Boolean)),
      div({ alignItems: 'flex-end' }, [
        ...(grade ? [wide(grade, 78, RAISED), div({ fontSize: 17, margin: '0 28px 2px 12px', ...SHADED }, 'Grade')] : []),
        ...(rank ? [wide(`#${rank}`, grade ? 46 : 78, RAISED), div({ fontSize: 17, marginLeft: 12, marginBottom: 2, ...SHADED }, 'Overall')] : []),
        ...(!grade && !rank ? [div({ background: 'rgba(8,8,10,0.72)', borderTop: '1px solid rgba(255,255,255,0.35)', boxShadow: '0 6px 14px rgba(0,0,0,0.45)', color: INK, fontSize: 17, padding: '8px 14px' }, `Scouting: ${GATE[gate].name}`)] : []),
      ]),
    ]),
  ].filter(Boolean));
}

const section = (title, body, note = null) => div({ flexDirection: 'column', padding: `26px ${PAD}px 0` }, [
  div({ justifyContent: 'space-between' }, [heading(title), note ? quiet(note) : null].filter(Boolean)),
  ...[].concat(body),
]);

function ranges(p, fields, gate, look) {
  const gap = 28, width = (INNER - gap) / 2, rows = Math.ceil(fields.length / 2);
  return div({ justifyContent: 'space-between' }, [0, 1].map((c) =>
    div({ flexDirection: 'column', width }, fields.slice(c * rows, (c + 1) * rows).map((f) => {
      const range = attrDisplay(Number(p[f]), gate, f);
      const [lo, hi] = range.split('-').map(Number);
      return meter(ATTR_LABELS[f] || f, `${lo}–${hi}`, width, look.bright, (lo + hi) / 2);
    }))));
}

const points = (title, items) => div({ flexDirection: 'column', width: (INNER - 28) / 2 }, [
  heading(title),
  ...items.slice(0, 4).map((t) => div({ borderTop: LINE, padding: '9px 0', fontSize: 16, lineHeight: 1.35 }, String(t))),
]);

const words = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x.trim()) : []);

/**
 * @param {object} p     gate-safe prospect row (draftProspects.js)
 * @param {number} gate  0-4, the class's scouting gate
 * @returns {Promise<Buffer>} JPEG
 */
export async function renderProspectCard(p, gate) {
  const { children, look, photo, logo } = await layout(p, gate);
  const foil = teamFoil(look); // the school's colour: a dev trait tint would give the trait away
  return renderStage(children, {
    floor: HERO - 3,
    scene: wallScene({ height: HERO, areas: [{ look, foil, from: 0, to: WIDE, light: 165 }] }),
    front: wallFront({ height: HERO, foils: [foil] }),
    behind: logo ? [img(logo, 360, 360, { position: 'absolute', left: 500, top: -14, opacity: 0.2 })] : null,
    figures: [standIn(photo, { ...look, logo }, foil, { x: -2, y: HERO - PHOTO, size: PHOTO })],
  });
}

/** The card's contents before drawing, so tests can read every word on it. */
export const prospectTree = async (p, gate) => (await layout(p, gate)).children;

async function layout(p, gate) {
  gate = [1, 2, 3, 4].includes(Number(gate)) ? Number(gate) : 0;
  const pos = positionGroup(p.player_position);
  const look = colorLook(p.college ? `#${String(getCollegeColor(p.college)).replace('#', '')}` : null);
  const logoUrl = p.college ? getCollegeLogoUrl(p.college) : null;
  const [logo, photo] = await Promise.all([logoUrl ? loadLogoDataUri(logoUrl).catch(() => null) : null, loadPhoto(p)]);

  const has = (f) => p[f] != null && Number(p[f]) > 0;
  const physical = PHYSICAL_KEYS.filter(has), key = (POSITION_KEYS[pos] || []).filter(has);
  const note = `${GATE[gate].name}: ${GATE[gate].range}-point ranges`;
  const ratings = gate < 1 ? [section('Ratings', quiet(`Locked. ${NEXT[0]}`))]
    : p.ratings_unavailable ? [section('Ratings', quiet('Rating ranges are on the Vault.'))]
      : [
        physical.length ? section('Physical', ranges(p, physical, gate, look), note) : null,
        key.length ? section(`Key ${pos} ratings`, ranges(p, key, gate, look), physical.length ? null : note) : null,
        physical.length || key.length ? null : section('Ratings', quiet('No ratings on file yet.')),
      ];

  const stats = gate >= 2 && Array.isArray(p.college_stats_by_season) ? p.college_stats_by_season.filter((r) => r?.stat_line).slice(-3) : [];
  const good = gate >= 3 ? words(p.strengths) : [], bad = gate >= 3 ? words(p.weaknesses) : [];
  const facts = [
    ['Height', gate >= 1 && p.height ? p.height : '—'],
    ['Weight', gate >= 1 && p.weight ? `${p.weight} lb` : '—'],
    ['Age', gate >= 1 && p.age ? p.age : '—'],
    ['Draft class', `Season ${p.draft_class_season ?? '—'}`],
  ];
  const report = [
    gate >= 2 && p.archetype ? ['Archetype', p.archetype] : null,
    gate >= 3 && p.round_projection ? ['Projected', p.round_projection] : null,
    gate >= 3 && p.bust_risk ? ['Bust risk', p.bust_risk] : null,
    p.declaration_uncertain ? ['Declaring', 'Not certain yet'] : null,
  ].filter(Boolean);

  const children = [
    hero(p, logo, { pos, gate, grade: gate >= 3 ? p.overall_grade : null, rank: gate >= 3 ? p.overall_rank : null }),
    statTiles(facts),
    report.length ? section('Scouting report', report.map(([k, v]) => div({ borderTop: LINE, padding: '9px 0', fontSize: 17 }, [
      div({ width: 150, flexShrink: 0, color: QUIET, fontSize: 16 }, k), div({ flex: 1 }, String(v))]))) : null,
    ...ratings.filter(Boolean),
    stats.length ? section('College stats', stats.map((r) => div({ borderTop: LINE, padding: '9px 0', fontSize: 16 }, [
      div({ width: 150, flexShrink: 0, color: QUIET }, r.season_number != null ? `Season ${r.season_number}` : r.college_year || 'College'),
      div({ flex: 1 }, String(r.stat_line))]))) : null,
    good.length || bad.length ? div({ justifyContent: 'space-between', padding: `26px ${PAD}px 0` }, [points('Strengths', good), points('Weaknesses', bad)]) : null,
    gate >= 1 && NEXT[gate] ? quiet(NEXT[gate], { padding: `20px ${PAD}px 0`, fontSize: 14 }) : null,
    div({ height: PAD + 4 }, []),
  ].filter(Boolean);
  return { children, look, photo, logo };
}
