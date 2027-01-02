// bracketCard.js — the /playoffs graphic: a two-sided bracket, AFC from the
// left, NFC from the right, meeting at the Super Bowl. `b` is buildBracket()
// from playoffBracket.js.

import { TEAMS } from './teamLogos.js';
import {
  div, PAD, QUIET, SHIELD, teamLook, img, wide, fitWide, quiet, heading,
} from './wideCard.js';
import { renderStage, lit, frame, shards, SILVER, GOLD, RAISED, GLASS } from './stage.js';
import { loadLogoDataUri } from './cardKit.js';

const WIDTH = 1320, COL = 156, GAP = 30, ROW = 46, BOX = ROW * 2 + 2, PITCH = 128;
const LINE_COLOR = 'rgba(190,205,235,0.4)', FADED = '#8C8A88';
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

/** Dark foil, red on the AFC side and blue on the NFC side. Confetti once there is a champion. */
const backdrop = (champ) => (W, h) => {
  const cx = W / 2;
  let confetti = '';
  if (champ) {
    let s = 5;
    const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const colors = [champ.field, champ.second ?? '#FFFFFF', '#F4F3EE', '#F2C94C'];
    for (let i = 0; i < 95; i++) {
      const a = next() * 6.283, d = 60 + next() * 190, x = cx + Math.cos(a) * d, v = 235 + Math.sin(a) * d * 0.62;
      const bit = `<rect x="${x}" y="${v}" width="${3 + next() * 5}" height="${5 + next() * 6}" fill="${colors[i % 4]}" opacity="${0.35 + next() * 0.6}" transform="rotate(${next() * 180} ${x} ${v})"/>`;
      // Keep it off the round names, the champion's name and the games.
      if (v < 340 && Math.abs(v - 136) > 16 && !(v > 280 && Math.abs(x - cx) < 100)) confetti += bit;
    }
  }
  return `<defs><radialGradient id="afc" cx="0" cy=".45" r=".62"><stop offset="0" stop-color="#8F1626" stop-opacity=".62"/><stop offset="1" stop-color="#8F1626" stop-opacity="0"/></radialGradient><radialGradient id="nfc" cx="1" cy=".45" r=".62"><stop offset="0" stop-color="#123F92" stop-opacity=".75"/><stop offset="1" stop-color="#123F92" stop-opacity="0"/></radialGradient><linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#12141D"/><stop offset="1" stop-color="#07080B"/></linearGradient></defs>
    ${['night', 'afc', 'nfc'].map((id) => `<rect width="${W}" height="${h}" fill="url(#${id})"/>`).join('')}
    ${shards(0, cx, h, ['#FF3B2F', '#B3121C', '#FF8A6B'], 0.5)}${shards(cx, W, h, ['#2F6BFF', '#123F92', '#8FB4FF'], 0.5)}<rect width="${W}" height="${h}" fill="#0A0B10" opacity=".5"/>
    <ellipse cx="${cx}" cy="245" rx="190" ry="130" fill="${champ ? lit(champ).glow : '#8C97B5'}" opacity="${champ ? 0.42 : 0.2}" filter="url(#wide)"/>
    ${confetti}`;
};

export async function renderBracketCard(b) {
  const sides = b.conferences.flatMap((c) => [c.bye, ...[...c.wild, ...c.div, c.title].flatMap((g) => [g.home, g.away]), ...c.hunt]).filter(Boolean);
  const looks = Object.fromEntries(await Promise.all([...new Set(sides.map((s) => s.abbr))].map(async (a) => [a, await teamLook(TEAMS[a].name)])));
  const shield = await loadLogoDataUri(SHIELD).catch(() => null);

  function teamRow(side, { score = null, lost = false, note = '', empty = '' }) {
    if (!side) return div({ background: GLASS.background, borderTop: '1px solid rgba(255,255,255,0.13)', height: ROW, width: COL, alignItems: 'center', padding: '0 12px', color: FADED, fontSize: 15 }, empty);
    const look = looks[side.abbr];
    const champion = b.champion?.abbr === side.abbr;
    const face = lost
      ? { background: 'rgba(8,9,14,0.62)', borderTop: '1px solid rgba(255,255,255,0.08)', color: FADED }
      : {
        background: `linear-gradient(180deg,rgba(255,255,255,0.24),rgba(255,255,255,0) 48%,rgba(0,0,0,${look.on === '#FFFFFF' ? 0.3 : 0.12})),linear-gradient(0deg,${look.field},${look.field})`,
        borderTop: '1px solid rgba(255,255,255,0.4)', color: look.on,
        boxShadow: champion ? `0 0 20px ${look.bright}, 0 7px 14px rgba(0,0,0,0.5)` : '0 7px 14px rgba(0,0,0,0.5)',
      };
    return div({ ...face, height: ROW, width: COL, alignItems: 'center', padding: '0 9px 0 8px' }, [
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
    div({ position: 'absolute', left: colX(3) - 10, width: COL + 20, top: MID - BOX / 2 - (champ ? 188 : 132), flexDirection: 'column', alignItems: 'center' }, champ
      ? [champ.logo ? img(champ.logo, 124) : null, wide(champ.nick.toUpperCase(), fitWide(champ.nick.toUpperCase(), COL + 20, 24), { marginTop: 8, ...RAISED }), quiet('Champions', { marginTop: 7, fontSize: 17, color: '#FFFFFF' })].filter(Boolean)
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

  return renderStage([
    div({ padding: `${PAD}px ${PAD}px 22px`, flexDirection: 'column' }, [wide('PLAYOFF BRACKET', 46, RAISED), quiet(when, { fontSize: 19, marginTop: 11 })]),
    div({ padding: `0 ${PAD}px 12px` }, labels.map((l, i) => div({ width: COL, marginRight: i < 6 ? GAP : 0, justifyContent: 'center', fontSize: 16, color: QUIET }, l))),
    div({ position: 'relative', height: H, width: WIDTH - PAD * 2, marginLeft: PAD }, [...half(b.conferences[0], 1), ...half(b.conferences[1], -1), ...center]),
    b.projected ? div({ padding: `30px ${PAD}px 0`, justifyContent: 'space-between' }, b.conferences.map(hunt)) : null,
    notes.length ? quiet(notes.join('  '), { padding: `20px ${PAD}px 0` }) : null,
    div({ height: PAD + 2 }, []),
  ].filter(Boolean), { width: WIDTH, scene: backdrop(champ), front: frame([champ ? GOLD : SILVER]) });
}
