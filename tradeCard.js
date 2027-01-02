// tradeCard.js — the "Trade Approved" graphic: what each team receives.
//
// Each team's half is its colour under foil, tinted by the dev trait of the
// best player it gets, who stands up front; everything else it gets is listed underneath.

import { splitName } from './playerCard.js';
import {
  div, WIDE, PAD, INNER, QUIET, teamLook, loadFaces, tile, devText, oneLine, wide, fitWide, quiet,
} from './wideCard.js';
import { renderStage, wallScene, wallFront, standIn, playerFoil, teamFoil, RAISED, SHADED, GLASS } from './stage.js';

const COL = (INNER - 20) / 2, HERO = 440, PHOTO = 330, ROW = 74;
const LEAN = 46; // how far the line between the teams leans each way

/** "Current R1 (via Indianapolis Colts)" -> { main: "Current R1", via: "via Indianapolis Colts" } */
export function splitPick(raw) {
  const m = /^(.*?)\s*\((via .+)\)\s*$/i.exec(String(raw));
  return m ? { main: m[1], via: m[2] } : { main: String(raw), via: null };
}

const facts = (p) => [p?.player_position, p?.player_age != null ? `age ${p.player_age}` : null].filter(Boolean).join(', ');

function playerRow({ name, player }, photo, look) {
  return div({ ...GLASS, borderLeft: `4px solid ${playerFoil(player?.player_devTrait).bar}`, alignItems: 'center', height: ROW, width: COL, marginBottom: 10 }, [
    tile(photo, name, ROW - 1, look),
    div({ flexDirection: 'column', flex: 1, marginLeft: 13 }, [
      oneLine(name, COL - ROW - 13 - 66, { fontSize: 18 }),
      div({ marginTop: 4 }, [quiet(facts(player) || 'Player', { fontSize: 14 }), devText(player?.player_devTrait, 14, { marginLeft: 10 })].filter(Boolean)),
    ]),
    player?.player_ovr != null ? wide(player.player_ovr, 26, { marginRight: 14 }) : null,
  ].filter(Boolean));
}

function pickRow(raw) {
  const { main, via } = splitPick(raw), width = COL - 32 - 62;
  return div({ ...GLASS, alignItems: 'center', height: via ? 60 : 52, width: COL, padding: '0 16px', marginBottom: 10 }, [
    div({ width: 62, flexShrink: 0, color: QUIET, fontSize: 15 }, 'Pick'),
    div({ flexDirection: 'column' }, [
      oneLine(main, width, { fontSize: 18 }),
      via ? oneLine(via, width, { fontSize: 14, color: QUIET, marginTop: 2 }) : null,
    ].filter(Boolean)),
  ]);
}

/** Who stands up front for a side, and the rows left for the list. */
function arrange({ players, picks }) {
  const ranked = players.map((p, i) => ({ ...p, i })).sort((a, b) => (Number(b.player?.player_ovr) || 0) - (Number(a.player?.player_ovr) || 0));
  const [lead = null, ...rest] = ranked;
  return { lead, rest, picks };
}

function nameplate(look, { lead, picks }, right) {
  const title = (lead ? splitName(lead.name)[1] : picks.length ? `${picks.length} pick${picks.length === 1 ? '' : 's'}` : 'Nothing').toUpperCase();
  const p = lead?.player;
  const detail = lead ? [p?.player_ovr != null ? `${p.player_ovr} overall` : null, facts(p)].filter(Boolean).join(', ') : '';
  return div({ width: 330, height: 124, flexDirection: 'column', alignItems: right ? 'flex-end' : 'flex-start', color: '#FFFFFF' }, [
    div({ fontSize: 17, marginBottom: 6, ...SHADED }, `${look.nick} receive`),
    wide(title, fitWide(title, 326, 44), RAISED),
    detail ? div({ marginTop: 10, fontSize: 16, ...SHADED }, detail) : null,
  ].filter(Boolean));
}

/**
 * @param {object} trade  TradeSubmission row
 * @param {object[]} sides  two of { team, players: [{ name, player|null }], picks: [label] },
 *   each holding what that team RECEIVES
 * @returns {Promise<Buffer>} JPEG
 */
export async function renderTradeCard(trade, sides) {
  const [looks, photos] = await Promise.all([
    Promise.all(sides.map((s) => teamLook(s.team))),
    Promise.all(sides.map((s) => loadFaces(s.players.map((p) => p.player)))),
  ]);
  const got = sides.map(arrange);
  const votes = Array.isArray(trade.votes) ? trade.votes : [];
  const count = (v) => votes.filter((x) => x.vote === v).length;
  const note = [
    trade.season_number != null ? `Season ${trade.season_number}` : null,
    votes.length ? `Committee vote ${count('approve')}–${count('reject')}` : null,
  ].filter(Boolean).join('  ·  ');
  const lists = got.map((g, s) => [
    ...g.rest.map((p) => playerRow(p, photos[s][p.i], looks[s])),
    ...g.picks.map(pickRow),
  ]);

  // One side empty: say so, or the gap reads as something missing.
  if (lists.some((l) => l.length)) lists.forEach((l, i) => { if (!l.length && got[i].lead) l.push(quiet('Nothing else', { padding: '4px 0' })); });

  const foils = got.map((g, i) => (g.lead?.player ? playerFoil(g.lead.player.player_devTrait) : teamFoil(looks[i])));
  const H = HERO, mid = WIDE / 2, leanAt = (y) => mid + LEAN - (2 * LEAN * y) / H;
  return renderStage([
    div({ height: H, padding: `20px ${PAD}px 0`, flexDirection: 'column', justifyContent: 'space-between', color: '#FFFFFF' }, [
      div({ flexDirection: 'column', alignItems: 'center' }, [
        wide('TRADE APPROVED', 54, RAISED),
        note ? div({ fontSize: 17, marginTop: 11, ...SHADED }, note) : null,
      ].filter(Boolean)),
      div({ justifyContent: 'space-between' }, got.map((g, i) => nameplate(looks[i], g, i === 1))),
    ]),
    lists.some((l) => l.length)
      ? div({ justifyContent: 'space-between', padding: `24px ${PAD}px 14px` }, lists.map((l) => div({ width: COL, flexDirection: 'column' }, l)))
      : div({ height: 0 }, []),
  ], {
    floor: H - 3,
    scene: wallScene({
      height: H,
      areas: [{ look: looks[0], foil: foils[0], from: 0, to: mid, light: 190, slant: LEAN }, { look: looks[1], foil: foils[1], from: mid, to: WIDE, light: 610, slant: LEAN }],
    }),
    front: wallFront({ height: H, foils, top: 0.6, foot: 0.86, seam: `M${leanAt(112)} 112L${leanAt(H + 10)} ${H + 10}` }),
    behind: looks.map((l, i) => (l.logo ? { type: 'img', props: { src: l.logo, width: 300, height: 300, style: { position: 'absolute', left: i ? 560 : -60, top: 80, opacity: got[i].lead && photos[i][got[i].lead.i] ? 0.2 : 0, objectFit: 'contain' } } } : null)).filter(Boolean),
    figures: got.map((g, i) => standIn(g.lead ? photos[i][g.lead.i] : null, looks[i], foils[i], { x: i ? 452 : 18, y: 108, size: PHOTO, side: i ? -1 : 1, fade: 0.3 })),
  });
}
