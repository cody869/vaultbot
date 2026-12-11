// digestFrontPage.js — the weekly digest card ("Front Page" layout).
//
// One tall card, top to bottom:
//   hero          headline, summary, game of the week
//   scoreboard    every final of the week, with owners
//   players       Offensive / Defensive Player of the Week, with EA headshots
//   leaders       passing / rushing / receiving / defense
//   spotlight + playoff picture
//                 the picture changes through the season (see buildPicture):
//                 division leaders -> seed race -> bracket
//   next week     the featured matchup and its blurb
//   around the league
//                 dev upgrades, suspensions, trades, Survivor, Vegas
//
// Every section is optional and simply drops out when its data is missing, so
// a playoff week (fewer games, no spotlight) or the Super Bowl still lays out.
// The renderer only draws: the data is gathered and shaped by digestData.js.

import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { loadFonts, loadLogoDataUri } from './cardKit.js';
import { TEAMS, getTeam } from './teamLogos.js';
import { renderMedallion } from './heroCard.js';
import { PORTRAIT_FRAMING } from './playerCard.js';

const W = 900;
const P = 32;
const INNER = W - 2 * P;

const C = {
  bg: '#0B0E13', panel: '#141922', line: 'rgba(255,255,255,0.08)',
  gold: '#D4A843', text: '#F3F4F6', sub: '#9AA3B2', dim: '#5B6575', win: '#FFFFFF',
  green: '#4ADE80', red: '#F87171', blue: '#60A5FA',
};

// --- tiny helpers ----------------------------------------------------------------

const div = (style, children = []) => ({ type: 'div', props: { style: { display: 'flex', ...style }, children: Array.isArray(children) ? children.filter(Boolean) : children } });
const txt = (s, style = {}) => div(style, String(s ?? ''));
const img = (src, w, h, style = {}) => (src ? { type: 'img', props: { src, width: w, height: h, style: { objectFit: 'contain', ...style } } } : div({ width: w, height: h }));
const label = (s, style = {}) => txt(String(s).toUpperCase(), { fontSize: 13, letterSpacing: 2.2, color: C.gold, ...style });
const teamColor = (abbr) => TEAMS[abbr]?.color || '#334155';
const teamName = (abbr) => TEAMS[abbr]?.name || abbr;
const rec = (r) => (r ? `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}` : '');

function hexA(hex, a) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

// Logos are loaded once per render for exactly the teams on the card.
let LOGOS = {};
const logo = (abbr, size, style = {}) => img(LOGOS[abbr], size, size, style);

async function loadLogos(abbrs) {
  LOGOS = {};
  await Promise.all([...new Set(abbrs.filter((a) => TEAMS[a]))].map(async (a) => {
    try { LOGOS[a] = await loadLogoDataUri(getTeam(a).logoUrl); } catch { LOGOS[a] = null; }
  }));
}

// --- sections ----------------------------------------------------------------------

function hero(m) {
  const tg = m.topGame;
  const accent = tg ? teamColor(tg.hs >= tg.as ? tg.home : tg.away) : C.gold;
  return div({ flexDirection: 'column', padding: `28px ${P}px 26px`, background: `linear-gradient(135deg, ${hexA(accent, 0.85)} 0%, ${C.bg} 62%)` }, [
    div({ justifyContent: 'space-between', alignItems: 'flex-start' }, [
      div({ flexDirection: 'column', width: tg ? 560 : INNER }, [
        label(`Season ${m.season} · ${m.weekLabel} recap`, { color: '#E9D9A8' }),
        txt(m.headline, { fontFamily: 'Anton', fontSize: 48, color: C.text, marginTop: 8, lineHeight: 1.05 }),
        m.summary ? txt(m.summary, { fontSize: 16, color: '#D7DCE4', marginTop: 12, lineHeight: 1.35 }) : null,
      ]),
      tg ? div({ flexDirection: 'column', alignItems: 'center', width: 240, background: 'rgba(0,0,0,0.35)', borderRadius: 12, padding: '14px 12px', border: `1px solid ${hexA(C.gold, 0.5)}` }, [
        label('Game of the week', { fontSize: 11 }),
        div({ alignItems: 'center', marginTop: 10 }, [
          div({ flexDirection: 'column', alignItems: 'center', width: 70 }, [logo(tg.away, 56), txt(tg.awayOwner || tg.away, { fontSize: 11, color: C.sub, marginTop: 4 })]),
          div({ flexDirection: 'column', alignItems: 'center', margin: '0 8px' }, [
            txt(`${tg.as}-${tg.hs}`, { fontFamily: 'Anton', fontSize: 40, color: C.text }),
            txt('FINAL', { fontSize: 10, color: C.sub, letterSpacing: 2 }),
          ]),
          div({ flexDirection: 'column', alignItems: 'center', width: 70 }, [logo(tg.home, 56), txt(tg.homeOwner || tg.home, { fontSize: 11, color: C.sub, marginTop: 4 })]),
        ]),
      ]) : null,
    ]),
  ]);
}

const section = (title, body, extra = {}) => div({ flexDirection: 'column', padding: `20px ${P}px`, borderTop: `1px solid ${C.line}`, ...extra }, [
  label(title), div({ marginTop: 12, flexDirection: 'column' }, [body]),
]);

function scoreTile(g, w) {
  const side = (abbr, score, won, owner, right) => div({ flexDirection: 'column', alignItems: right ? 'flex-end' : 'flex-start', flex: 1 }, [
    div({ alignItems: 'center', flexDirection: right ? 'row-reverse' : 'row' }, [
      logo(abbr, 24),
      txt(score, { fontFamily: 'Anton', fontSize: 24, color: won ? C.win : C.dim, margin: right ? '0 8px 0 0' : '0 0 0 8px' }),
    ]),
    txt(owner || abbr, { fontSize: 10, color: won ? C.sub : C.dim, marginTop: 2 }),
  ]);
  return div({ width: w, padding: '8px 10px', background: C.panel, borderRadius: 8, border: `1px solid ${C.line}`, alignItems: 'center' }, [
    side(g.away, g.as, g.winner === 'away', g.awayOwner, false),
    txt(g.winner === 'tie' ? 'TIE' : '@', { fontSize: 11, color: C.dim, margin: '0 4px' }),
    side(g.home, g.hs, g.winner === 'home', g.homeOwner, true),
  ]);
}

function scoreboard(m) {
  if (!m.games?.length) return null;
  // 4 across for a full week; fewer, wider tiles for playoff rounds.
  const cols = m.games.length >= 4 ? 4 : m.games.length;
  const gap = 10;
  const w = Math.floor((INNER - gap * (cols - 1)) / cols);
  return section(`${m.weekLabel} scoreboard`, div({ flexWrap: 'wrap', width: INNER }, m.games.map((g, i) =>
    div({ marginBottom: gap, marginRight: (i + 1) % cols === 0 ? 0 : gap }, [scoreTile(g, w)]))));
}

function potwCard(p, kind, w, h = 200) {
  const col = teamColor(p.team);
  return div({ width: w, height: h, borderRadius: 12, overflow: 'hidden', position: 'relative',
    background: `linear-gradient(120deg, ${hexA(col, 0.55)} 0%, ${C.panel} 70%)`, border: `1px solid ${hexA(col, 0.6)}` }, [
    // Headshot medallion; sprite or logo when there's no portrait.
    p.medallion
      ? img(p.medallion, 150, 150, { position: 'absolute', right: 16, top: 25, borderRadius: 75, border: `3px solid ${hexA(col, 0.9)}` })
      : p.sprite
        ? img(p.sprite, Math.round(h * 0.95 * 0.62), Math.round(h * 0.95), { position: 'absolute', right: 8, bottom: 0 })
        : logo(p.team, 150, { position: 'absolute', right: -10, bottom: -10, opacity: 0.22 }),
    div({ flexDirection: 'column', padding: '16px 18px', width: w - 180 }, [
      label(`${kind} Player of the Week`, { fontSize: 11 }),
      txt(p.name, { fontFamily: 'Anton', fontSize: 30, color: C.text, marginTop: 6, lineHeight: 1.05 }),
      div({ alignItems: 'center', marginTop: 6 }, [logo(p.team, 18), txt(`${p.position} · ${teamName(p.team)}`, { fontSize: 14, color: C.sub, marginLeft: 6 })]),
      txt(p.statLine, { fontSize: 14, color: C.text, marginTop: 10, lineHeight: 1.3 }),
      div({ marginTop: 10, alignItems: 'center' }, [
        p.points != null ? div({ background: C.gold, color: '#111', fontSize: 13, padding: '3px 9px', borderRadius: 4 }, `${p.points} PTS`) : null,
        p.result ? txt(p.result === 'W' ? 'WIN' : p.result === 'L' ? 'LOSS' : 'TIE', { fontSize: 12, color: p.result === 'W' ? C.green : C.red, marginLeft: 8 }) : null,
      ]),
    ]),
  ]);
}

function players(m) {
  const list = [m.potw?.offense && ['Offensive', m.potw.offense], m.potw?.defense && ['Defensive', m.potw.defense]].filter(Boolean);
  if (!list.length) return null;
  const w = list.length === 2 ? Math.floor((INNER - 16) / 2) : INNER;
  return section('Players of the week', div({ justifyContent: 'space-between', width: INNER }, list.map(([k, p]) => potwCard(p, k, w))));
}

function leaders(m, title = 'Stat leaders') {
  if (!m.leaders?.length) return null;
  const w = Math.floor(INNER / m.leaders.length) - 8;
  return section(title, div({ justifyContent: 'space-between', width: INNER }, m.leaders.map((s) => div({ flexDirection: 'column', width: w }, [
    label(s.category, { fontSize: 11 }),
    div({ alignItems: 'center', marginTop: 6 }, [logo(s.team, 22), txt(s.name, { fontSize: 16, color: C.text, marginLeft: 6 })]),
    txt(s.statLine, { fontFamily: 'Anton', fontSize: 20, color: C.text, marginTop: 4 }),
  ]))));
}

function spotlightCard(sp, w) {
  return div({ width: w, minHeight: 230, borderRadius: 12, overflow: 'hidden', position: 'relative', background: `linear-gradient(140deg, ${hexA(teamColor(sp.team), 0.6)} 0%, ${C.panel} 75%)`, border: `1px solid ${C.line}` }, [
    sp.sprite
      ? img(sp.sprite, 130, 210, { position: 'absolute', right: 6, bottom: 0 })
      : logo(sp.team, 200, { position: 'absolute', right: -20, bottom: -10, opacity: 0.22 }),
    div({ flexDirection: 'column', padding: 16, width: w - 140 }, [
      div({ alignItems: 'center' }, [logo(sp.team, 26), txt(teamName(sp.team), { fontFamily: 'Anton', fontSize: 28, color: C.text, marginLeft: 8 })]),
      txt([sp.owner, sp.record, sp.pointDiff != null ? `${sp.pointDiff > 0 ? '+' : ''}${sp.pointDiff} diff` : null].filter(Boolean).join(' · '), { fontSize: 13, color: C.sub, marginTop: 4 }),
      sp.result ? txt(sp.result, { fontSize: 15, color: C.text, marginTop: 10 }) : null,
      sp.topPerformer ? txt(sp.topPerformer, { fontSize: 13, color: C.sub, marginTop: 6, lineHeight: 1.3 }) : null,
      sp.nextOpponent ? txt(`Next: ${sp.nextOpponent}`, { fontSize: 13, color: C.gold, marginTop: 8 }) : null,
    ]),
  ]);
}

// --- playoff picture (phase-dependent) -------------------------------------------

const STATUS = {
  div: { text: 'DIV', color: C.gold },
  in: { text: 'IN', color: C.green },
  out: { text: 'OUT', color: C.red },
};

function divisionLeaders(pic, w) {
  const colW = Math.floor((w - 16) / 2);
  return div({ justifyContent: 'space-between', width: w }, pic.conferences.map((c) => div({ flexDirection: 'column', width: colW }, [
    label(c.name, { fontSize: 11, marginBottom: 4 }),
    ...c.divisions.map((d) => div({ alignItems: 'center', padding: '5px 0', borderBottom: `1px solid ${C.line}` }, [
      txt(d.name, { fontSize: 12, color: C.sub, width: 46 }), logo(d.leader.abbr, 18),
      txt(d.leader.abbr, { fontSize: 14, color: C.text, marginLeft: 6, flex: 1 }),
      txt(rec(d.leader), { fontSize: 14, color: C.text }),
    ])),
  ])));
}

function seedRace(pic, w) {
  const colW = Math.floor((w - 16) / 2);
  const row = (r, seed) => div({ alignItems: 'center', padding: '4px 0', borderBottom: `1px solid ${C.line}`, opacity: r.status === 'out' ? 0.5 : 1 }, [
    txt(seed ?? '–', { fontFamily: 'Anton', fontSize: 15, width: 18, color: seed === 1 ? C.gold : C.sub }), logo(r.abbr, 18),
    txt(r.abbr, { fontSize: 14, color: C.text, marginLeft: 6, width: 42 }),
    txt(rec(r), { fontSize: 14, color: C.text, flex: 1 }),
    r.status ? txt(STATUS[r.status].text, { fontSize: 10, color: STATUS[r.status].color, letterSpacing: 1 }) : null,
  ]);
  return div({ justifyContent: 'space-between', width: w }, pic.conferences.map((c) => div({ flexDirection: 'column', width: colW }, [
    label(c.name, { fontSize: 11, marginBottom: 4 }),
    ...c.seeds.map((r, i) => row(r, i + 1)),
    c.hunt?.length ? txt('IN THE HUNT', { fontSize: 10, color: C.dim, letterSpacing: 1.5, marginTop: 6, marginBottom: 2 }) : null,
    ...(c.hunt || []).map((r) => row(r, null)),
  ])));
}

function bracket(pic, w) {
  const line = (g) => {
    const aw = g.played && g.as > g.hs, hw = g.played && g.hs > g.as;
    // Mirrored halves so the scores meet in the middle: "6 ATL 10 @ 24 DET 3".
    const side = (abbr, seed, score, won, right) => div({ alignItems: 'center', width: Math.floor((w - 30) / 2), flexDirection: right ? 'row-reverse' : 'row' }, [
      txt(seed ?? '', { fontSize: 11, color: C.sub, width: 14, justifyContent: right ? 'flex-end' : 'flex-start' }), logo(abbr, 18),
      txt(abbr, { fontSize: 13, color: !g.played || won ? C.text : C.dim, margin: '0 5px', flex: 1, justifyContent: right ? 'flex-end' : 'flex-start' }),
      g.played ? txt(score, { fontFamily: 'Anton', fontSize: 15, color: won ? C.win : C.dim }) : null,
    ]);
    return div({ alignItems: 'center', padding: '3px 0', borderBottom: `1px solid ${C.line}` }, [
      side(g.away, g.awaySeed, g.as, aw, false), txt('@', { fontSize: 11, color: C.dim, width: 30, justifyContent: 'center' }), side(g.home, g.homeSeed, g.hs, hw, true),
    ]);
  };
  return div({ flexDirection: 'column', width: w }, pic.rounds.map((r) => div({ flexDirection: 'column', marginBottom: 8 }, [
    label(r.name, { fontSize: 11, marginBottom: 2 }),
    ...r.games.map(line),
  ])));
}

function picture(pic, w) {
  if (!pic) return null;
  const title = { divisions: 'Division leaders', race: 'Playoff race', bracket: 'Playoff bracket' }[pic.phase];
  const body = pic.phase === 'divisions' ? divisionLeaders(pic, w) : pic.phase === 'race' ? seedRace(pic, w) : bracket(pic, w);
  return div({ flexDirection: 'column', width: w }, [label(title, { marginBottom: 12 }), body]);
}

function middleRow(m) {
  const pic = m.picture;
  if (!m.spotlight && !pic) return null;
  if (m.spotlight && pic) {
    const w = Math.floor((INNER - 20) / 2);
    return div({ padding: `20px ${P}px`, borderTop: `1px solid ${C.line}`, justifyContent: 'space-between' }, [
      div({ flexDirection: 'column' }, [label('Team spotlight', { marginBottom: 12 }), spotlightCard(m.spotlight, w)]),
      picture(pic, w),
    ]);
  }
  return div({ padding: `20px ${P}px`, borderTop: `1px solid ${C.line}`, flexDirection: 'column' }, [
    m.spotlight ? div({ flexDirection: 'column' }, [label('Team spotlight', { marginBottom: 12 }), spotlightCard(m.spotlight, INNER)]) : picture(pic, INNER),
  ]);
}

function nextWeek(m) {
  const ng = m.nextGame;
  if (!ng) return null;
  return section(`${m.nextWeekLabel} · game of the week`, div({ alignItems: 'center', width: INNER, padding: '12px 14px', borderRadius: 10, background: hexA(C.gold, 0.1), border: `1px solid ${hexA(C.gold, 0.5)}` }, [
    div({ alignItems: 'center', width: 330 }, [
      txt(ng.awaySeed ?? '', { fontSize: 13, color: C.sub, width: 16 }), logo(ng.away, 40),
      txt(ng.awayOwner || ng.away, { fontSize: 15, color: C.text, marginLeft: 8, width: 110 }),
      txt('@', { fontSize: 14, color: C.dim, margin: '0 10px' }),
      txt(ng.homeSeed ?? '', { fontSize: 13, color: C.sub, width: 16 }), logo(ng.home, 40),
      txt(ng.homeOwner || ng.home, { fontSize: 15, color: C.text, marginLeft: 8, width: 110 }),
    ]),
    ng.blurb ? txt(ng.blurb, { fontSize: 13, color: C.sub, lineHeight: 1.35, marginLeft: 18, flex: 1 }) : null,
  ]));
}

function facts(m, title = 'Around the league') {
  if (!m.facts?.length) return null;
  const chip = (f) => div({ fontSize: 12, color: f.color || C.sub, border: `1px solid ${hexA(f.color || C.sub, 0.5)}`, padding: '3px 8px', borderRadius: 4, marginRight: 6, marginBottom: 6 }, f.text);
  return section(title, div({ flexWrap: 'wrap', width: INNER }, m.facts.map(chip)), { paddingBottom: 18 });
}

// --- render -------------------------------------------------------------------------

function teamsIn(m) {
  return [
    m.topGame?.home, m.topGame?.away,
    ...(m.games || []).flatMap((g) => [g.home, g.away]),
    m.potw?.offense?.team, m.potw?.defense?.team,
    ...(m.leaders || []).map((s) => s.team),
    m.spotlight?.team, m.nextGame?.home, m.nextGame?.away,
    ...(m.awards || []).map((a) => a.team),
    m.champion?.team,
    ...(m.picture?.conferences || []).flatMap((c) => [...(c.seeds || []), ...(c.hunt || []), ...(c.divisions || []).map((d) => d.leader)].map((r) => r.abbr)),
    ...(m.picture?.rounds || []).flatMap((r) => r.games.flatMap((g) => [g.home, g.away])),
  ].filter(Boolean);
}

async function toPng(children, fonts) {
  const tree = div({ width: W, flexDirection: 'column', background: C.bg, fontFamily: 'Barlow', border: `3px solid ${C.gold}` }, children);
  const svg = await satori(tree, { width: W, height: 4000, fonts });
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: W * 2 } }).render().asPng();
  // Trim the transparent canvas below the content.
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  let last = info.height - 1;
  outer: for (; last > 0; last--) {
    for (let x = 0; x < info.width; x += 3) if (data[(last * info.width + x) * info.channels + 3] > 0) break outer;
  }
  return sharp(png).extract({ left: 0, top: 0, width: info.width, height: last + 1 }).png().toBuffer();
}

/**
 * @param {object} m  model from digestData.js buildDigestModel()
 * @returns {Promise<Buffer>} PNG, 1800 px wide, as tall as its content
 */
export async function renderDigestFrontPage(m) {
  const fonts = await loadFonts();
  await loadLogos(teamsIn(m));
  // Headshot medallions, team-colour glow (same framing as the /player card).
  for (const p of [m.potw?.offense, m.potw?.defense].filter(Boolean)) {
    p.medallion = p.photo ? await renderMedallion(p.photo, teamColor(p.team), p.name, fonts, PORTRAIT_FRAMING) : null;
  }
  return toPng([hero(m), scoreboard(m), players(m), leaders(m), middleRow(m), nextWeek(m), facts(m)], fonts);
}

// --- season recap ------------------------------------------------------------------

function seasonHero(m) {
  const ch = m.champion;
  const col = ch ? teamColor(ch.team) : C.gold;
  const sb = m.superBowl;
  return div({ position: 'relative', flexDirection: 'column', padding: `28px ${P}px 26px`, overflow: 'hidden', background: `linear-gradient(135deg, ${hexA(col, 0.9)} 0%, ${C.bg} 65%)` }, [
    ch ? logo(ch.team, 380, { position: 'absolute', right: -60, top: -40, opacity: 0.1 }) : null,
    div({ justifyContent: 'space-between', alignItems: 'flex-start' }, [
      div({ flexDirection: 'column', width: sb ? 560 : INNER }, [
        label(`Season ${m.season} · Season recap`, { color: '#E9D9A8' }),
        txt(m.headline, { fontFamily: 'Anton', fontSize: 48, color: C.text, marginTop: 8, lineHeight: 1.05 }),
        m.summary ? txt(m.summary, { fontSize: 16, color: '#D7DCE4', marginTop: 12, lineHeight: 1.35 }) : null,
      ]),
      sb ? div({ flexDirection: 'column', alignItems: 'center', width: 240, background: 'rgba(0,0,0,0.35)', borderRadius: 12, padding: '14px 12px', border: `1px solid ${hexA(C.gold, 0.5)}` }, [
        label('Super Bowl', { fontSize: 11 }),
        div({ alignItems: 'center', marginTop: 10 }, [
          div({ flexDirection: 'column', alignItems: 'center', width: 70 }, [logo(sb.away, 56), txt(sb.awayOwner || sb.away, { fontSize: 11, color: C.sub, marginTop: 4 })]),
          div({ flexDirection: 'column', alignItems: 'center', margin: '0 8px' }, [
            txt(`${sb.as}-${sb.hs}`, { fontFamily: 'Anton', fontSize: 40, color: C.text }),
            txt('FINAL', { fontSize: 10, color: C.sub, letterSpacing: 2 }),
          ]),
          div({ flexDirection: 'column', alignItems: 'center', width: 70 }, [logo(sb.home, 56), txt(sb.homeOwner || sb.home, { fontSize: 11, color: C.sub, marginTop: 4 })]),
        ]),
      ]) : null,
    ]),
  ]);
}

function awardCard(a, w) {
  const col = teamColor(a.team);
  return div({ width: w, height: 168, borderRadius: 12, overflow: 'hidden', position: 'relative', flexDirection: 'column', padding: '14px 14px',
    background: `linear-gradient(150deg, ${hexA(col, a.featured ? 0.7 : 0.45)} 0%, ${C.panel} 75%)`, border: `1px solid ${a.featured ? C.gold : hexA(col, 0.5)}` }, [
    a.medallion
      ? img(a.medallion, 84, 84, { position: 'absolute', right: 10, bottom: 10, borderRadius: 42, border: `2px solid ${hexA(col, 0.9)}` })
      : logo(a.team, 96, { position: 'absolute', right: -8, bottom: -8, opacity: 0.3 }),
    label(a.title, { fontSize: 11 }),
    txt(a.name, { fontFamily: 'Anton', fontSize: 24, color: C.text, marginTop: 8, lineHeight: 1.05, width: a.medallion ? w - 120 : w - 28 }),
    div({ alignItems: 'center', marginTop: 8, width: a.medallion ? w - 120 : w - 28 }, [logo(a.team, 18), txt(a.sub, { fontSize: 13, color: C.sub, marginLeft: 6, flex: 1 })]),
  ]);
}

function awards(m) {
  if (!m.awards?.length) return null;
  const cols = Math.min(4, m.awards.length);
  const gap = 12;
  const w = Math.floor((INNER - gap * (cols - 1)) / cols);
  return section('Season awards', div({ flexWrap: 'wrap', width: INNER }, m.awards.map((a, i) =>
    div({ marginBottom: gap, marginRight: (i + 1) % cols === 0 ? 0 : gap }, [awardCard(a, w)]))));
}

function storylines(m) {
  if (!m.storylines?.length) return null;
  return section('Storylines', div({ flexDirection: 'column', width: INNER }, m.storylines.map((t) =>
    div({ marginBottom: 8, alignItems: 'flex-start' }, [txt('•', { color: C.gold, fontSize: 16, width: 18 }), txt(t, { fontSize: 16, color: C.text, lineHeight: 1.35, flex: 1 })]))));
}

/**
 * @param {object} m  model from digestData.js buildSeasonModel()
 * @returns {Promise<Buffer>} PNG, 1800 px wide
 */
export async function renderSeasonFrontPage(m) {
  const fonts = await loadFonts();
  await loadLogos(teamsIn(m));
  for (const a of m.awards || []) {
    a.medallion = a.photo ? await renderMedallion(a.photo, teamColor(a.team), a.name, fonts, PORTRAIT_FRAMING) : null;
  }
  // Full bracket in two columns: early rounds left, conference + Super Bowl right.
  let bracketSection = null;
  if (m.picture?.rounds?.length) {
    const colW = Math.floor((INNER - 24) / 2);
    const left = m.picture.rounds.filter((r) => /Wild|Divisional/.test(r.name));
    const right = m.picture.rounds.filter((r) => !left.includes(r));
    bracketSection = section('Playoff bracket', div({ justifyContent: 'space-between', width: INNER }, [
      bracket({ rounds: left }, colW), right.length ? bracket({ rounds: right }, colW) : null,
    ]));
  }
  return toPng([seasonHero(m), awards(m), leaders(m, 'Season leaders'), bracketSection, storylines(m), facts(m, 'Season by the numbers')], fonts);
}
