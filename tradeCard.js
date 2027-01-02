// tradeCard.js — the "Trade Approved" graphic: what each team receives.

import { loadLogoDataUri } from './cardKit.js';
import {
  div, INNER, PAD, PANEL, QUIET, LINE, SHIELD, teamLook, loadFaces, tile, devText, img, oneLine, wide, fitWide, quiet, renderWide,
} from './wideCard.js';

const COL = (INNER - 16) / 2;
const PHOTO = 84;
const TEXT = COL - PHOTO - 14 - 16;

/** "Current R1 (via Indianapolis Colts)" -> { main: "Current R1", via: "via Indianapolis Colts" } */
export function splitPick(raw) {
  const m = /^(.*?)\s*\((via .+)\)\s*$/i.exec(String(raw));
  return m ? { main: m[1], via: m[2] } : { main: String(raw), via: null };
}

function playerRow({ name, player }, photo, look) {
  const facts = [player?.player_position, player?.player_age != null ? `age ${player.player_age}` : null].filter(Boolean).join(', ');
  return div({ alignItems: 'center', height: PHOTO, padding: '0 16px 0 0', borderTop: LINE }, [
    tile(photo, name, PHOTO - 1, look),
    div({ flexDirection: 'column', flex: 1, marginLeft: 14 }, [
      oneLine(name, TEXT - 62, { fontSize: 19 }),
      div({ alignItems: 'center', marginTop: 5 }, [
        quiet(facts || 'Player'),
        devText(player?.player_devTrait, 15, { marginLeft: 10 }),
      ].filter(Boolean)),
    ]),
    player?.player_ovr != null ? wide(player.player_ovr, 31) : null,
  ].filter(Boolean));
}

function pickRow(raw) {
  const { main, via } = splitPick(raw);
  return div({ alignItems: 'center', height: 54, padding: '0 16px', borderTop: LINE }, [
    div({ width: 82, flexShrink: 0, color: QUIET, fontSize: 15 }, 'Pick'),
    div({ flexDirection: 'column' }, [
      oneLine(main, TEXT, { fontSize: 18 }),
      via ? oneLine(via, TEXT, { fontSize: 14, color: QUIET, marginTop: 1 }) : null,
    ].filter(Boolean)),
  ]);
}

function side(look, { players, picks }, photos) {
  const rows = [...players.map((p, i) => playerRow(p, photos[i], look)), ...picks.map(pickRow)];
  const nick = look.nick.toUpperCase();
  return div({ width: COL, flexDirection: 'column', background: PANEL }, [
    div({ height: 104, background: look.field, color: look.on, position: 'relative', overflow: 'hidden', alignItems: 'center', padding: '0 16px' }, [
      look.logo ? img(look.logo, 150, 150, { position: 'absolute', right: -22, top: -23, opacity: 0.32 }) : null,
      div({ flexDirection: 'column' }, [
        wide(nick, fitWide(nick, COL - 36, 34)),
        div({ fontSize: 17, marginTop: 8 }, 'receive'),
      ]),
    ].filter(Boolean)),
    ...(rows.length ? rows : [quiet('Nothing in return', { padding: 16 })]),
  ]);
}

/**
 * @param {object} trade  TradeSubmission row
 * @param {object[]} sides  two of { team, players: [{ name, player|null }], picks: [label] },
 *   each holding what that team RECEIVES
 * @returns {Promise<Buffer>} PNG
 */
export async function renderTradeCard(trade, sides) {
  const [looks, photos, shield] = await Promise.all([
    Promise.all(sides.map((s) => teamLook(s.team))),
    Promise.all(sides.map((s) => loadFaces(s.players.map((p) => p.player)))),
    loadLogoDataUri(SHIELD).catch(() => null),
  ]);
  const votes = Array.isArray(trade.votes) ? trade.votes : [];
  const count = (v) => votes.filter((x) => x.vote === v).length;
  const note = [
    trade.season_number != null ? `Season ${trade.season_number}` : null,
    votes.length ? `Committee vote ${count('approve')}–${count('reject')}` : null,
  ].filter(Boolean).join('  ·  ');
  return renderWide([
    div({ alignItems: 'center', justifyContent: 'space-between', padding: `20px ${PAD}px` }, [
      div({ flexDirection: 'column' }, [
        wide('TRADE APPROVED', 42),
        note ? quiet(note, { fontSize: 17, marginTop: 10 }) : null,
      ].filter(Boolean)),
      shield ? img(shield, 78) : null,
    ].filter(Boolean)),
    div({ justifyContent: 'space-between', alignItems: 'stretch', padding: `0 ${PAD}px ${PAD}px` }, sides.map((s, i) => side(looks[i], s, photos[i]))),
  ]);
}
