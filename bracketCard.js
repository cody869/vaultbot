// bracketCard.js — the /playoffs graphic: a two-sided bracket, AFC from the
// left, NFC from the right, meeting at the Super Bowl. `b` is buildBracket()
// from playoffBracket.js.

import { TEAMS } from './teamLogos.js';
import {
  div, PAD, PANEL, QUIET, DIM, SHIELD, teamLook, img, wide, fitWide, quiet, heading, renderWide,
} from './wideCard.js';
import { loadLogoDataUri } from './cardKit.js';

const WIDTH = 1320, COL = 156, GAP = 30, ROW = 46, BOX = ROW * 2 + 2, PITCH = 128;
const LINE_COLOR = '#55545B';
const H = PITCH * 4 - (PITCH - BOX);
const MID = H / 2;
const colX = (i) => i * (COL + GAP);
const slotY = (i) => i * PITCH + BOX / 2; // centre of wild card slot i
const pairY = (i) => (slotY(i * 2) + slotY(i * 2 + 1)) / 2;
const bar = (left, top, width, height) => div({ position: 'absolute', left, top, width, height, background: LINE_COLOR }, []);
const record = (r) => (r ? `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}` : '');

/** Two lines in, one line out, between a pair of boxes and the next round. `dir` 1 runs right. */
function join(x, y1, y2, dir) {
  const from = dir > 0 ? x + COL : x, half = GAP / 2, left = (a, w) => (dir > 0 ? a : a - w);
  const spine = dir > 0 ? from + half : from - half;
  return [
    bar(left(from, half), y1 - 1, half, 2), bar(left(from, half), y2 - 1, half, 2),
    bar(spine - 1, y1 - 1, 2, y2 - y1 + 2), bar(left(spine, half), (y1 + y2) / 2 - 1, half, 2),
  ];
}

export async function renderBracketCard(b) {
  const sides = b.conferences.flatMap((c) => [c.bye, ...[...c.wild, ...c.div, c.title].flatMap((g) => [g.home, g.away]), ...c.hunt]).filter(Boolean);
  const looks = Object.fromEntries(await Promise.all([...new Set(sides.map((s) => s.abbr))].map(async (a) => [a, await teamLook(TEAMS[a].name)])));
  const shield = await loadLogoDataUri(SHIELD).catch(() => null);

  function teamRow(side, { score = null, lost = false, note = '', empty = '' }) {
    if (!side) return div({ height: ROW, width: COL, background: PANEL, alignItems: 'center', padding: '0 12px', color: DIM, fontSize: 15 }, empty);
    const look = looks[side.abbr];
    return div({ height: ROW, width: COL, background: lost ? PANEL : look.field, color: lost ? DIM : look.on, alignItems: 'center', padding: '0 9px 0 8px' }, [
      div({ width: 13, fontSize: 14, justifyContent: 'center' }, String(side.seed ?? '')),
      look.logo ? img(look.logo, 30, 30, { marginLeft: 4, marginRight: 6, opacity: lost ? 0.45 : 1 }) : null,
      wide(side.abbr, 16),
      div({ flex: 1, justifyContent: 'flex-end' }, score != null ? [wide(score, 19)] : note ? [div({ fontSize: 14 }, note)] : []),
    ].filter(Boolean));
  }

  const box = (x, y, g, opts = {}) => div({ position: 'absolute', left: x, top: y - BOX / 2, width: COL, height: BOX, flexDirection: 'column', justifyContent: 'space-between' }, [
    teamRow(g.away, { score: g.as, lost: g.won === 'home', note: opts.rec?.[g.away?.abbr], empty: opts.awayEmpty }),
    teamRow(g.home, { score: g.hs, lost: g.won === 'away', note: opts.rec?.[g.home?.abbr], empty: opts.homeEmpty }),
  ]);

  const half = (c, dir) => {
    const x = (i) => colX(dir > 0 ? i : 6 - i);
    const rec = b.projected ? Object.fromEntries(Object.entries(c.records).map(([a, r]) => [a, record(r)])) : {};
    return [
      ...join(x(0), slotY(0), slotY(1), dir), ...join(x(0), slotY(2), slotY(3), dir), ...join(x(1), pairY(0), pairY(1), dir),
      bar(dir > 0 ? x(2) + COL : x(2) - GAP, MID - 1, GAP, 2),
      // The top seed's first-round bye.
      div({ position: 'absolute', left: x(0), top: slotY(0) - BOX / 2, width: COL, height: BOX, flexDirection: 'column', justifyContent: 'space-between' }, [
        teamRow(c.bye, { note: c.bye && rec[c.bye.abbr] }), teamRow(null, { empty: 'First-round bye' }),
      ]),
      ...c.wild.map((g, i) => box(x(0), slotY(i + 1), g, { rec })),
      ...c.div.map((g, i) => box(x(1), pairY(i), g, { awayEmpty: i === 0 && g.home ? 'Lowest seed left' : '' })),
      box(x(2), MID, c.title),
    ];
  };

  const champ = b.champion && looks[b.champion.abbr];
  const center = [
    box(colX(3), MID, b.final),
    div({ position: 'absolute', left: colX(3) - 10, width: COL + 20, top: MID - BOX / 2 - (champ ? 176 : 132), flexDirection: 'column', alignItems: 'center' }, champ
      ? [champ.logo ? img(champ.logo, 112) : null, wide(champ.nick.toUpperCase(), fitWide(champ.nick.toUpperCase(), COL + 20, 24), { marginTop: 8 }), quiet('Champions', { marginTop: 7, fontSize: 16 })].filter(Boolean)
      : [shield ? img(shield, 108, 100) : null].filter(Boolean)),
  ];

  const labels = ['Wild card', 'Divisional', 'AFC title', 'Super Bowl', 'NFC title', 'Divisional', 'Wild card'];
  const when = b.projected ? `Season ${b.season}, if the playoffs started today (${b.weekOver ? 'after' : 'during'} Week ${b.week})` : `Season ${b.season}`;
  const hunt = (c, right) => div({ width: (WIDTH - PAD * 2 - 40) / 2, flexDirection: 'column' }, [
    heading(`${c.name} in the hunt`),
    div({}, c.hunt.length ? c.hunt.map((r) => div({ alignItems: 'center', marginRight: 22 }, [
      looks[r.abbr].logo ? img(looks[r.abbr].logo, 30, 30, { marginRight: 8 }) : null,
      wide(r.abbr, 15), quiet(record(r), { marginLeft: 8 }),
    ].filter(Boolean))) : [quiet('Nobody else can catch up')]),
  ]);
  const clinched = b.conferences.flatMap((c) => c.clinched.map((a) => TEAMS[a].name.split(' ').pop()));
  const notes = [
    clinched.length ? `Clinched: ${clinched.join(', ')}.` : null,
    b.projected || b.conferences.some((c) => c.div.some((g) => !g.home || !g.away)) ? 'After the wild card, the 1 seed plays the lowest seed left.' : null,
  ].filter(Boolean);

  return renderWide([
    div({ padding: `${PAD}px ${PAD}px 22px`, flexDirection: 'column' }, [wide('PLAYOFF BRACKET', 46), quiet(when, { fontSize: 19, marginTop: 11 })]),
    div({ padding: `0 ${PAD}px 12px` }, labels.map((l, i) => div({ width: COL, marginRight: i < 6 ? GAP : 0, justifyContent: 'center', fontSize: 16, color: QUIET }, l))),
    div({ position: 'relative', height: H, width: WIDTH - PAD * 2, marginLeft: PAD }, [...half(b.conferences[0], 1), ...half(b.conferences[1], -1), ...center]),
    b.projected ? div({ padding: `30px ${PAD}px 0`, justifyContent: 'space-between' }, b.conferences.map(hunt)) : null,
    notes.length ? quiet(notes.join('  '), { padding: `20px ${PAD}px 0` }) : null,
    div({ height: PAD + 2 }, []),
  ].filter(Boolean), WIDTH);
}
