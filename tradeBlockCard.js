// tradeBlockCard.js — the poster tradeBlockWatcher.js posts when a star is
// listed. (/tradeblock answers with the text list, tradeBlockEmbed.)
//
//   renderTradeBlockPoster  one team's block, its best (or newest) player up front
//   posterButtons           one button per pictured player, opening their Vault page
//
// `entries` are getTradeBlock() rows from vault.js.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { playerUrl } from './embeds.js';
import { widthOf } from './svgKit.js';
import { text, fitted, label, small, slab, arena, edgedLogo, page, ticket, miniCard, teamFacts, toJpeg } from './collectorCard.js';

const ALSO = 12; // as many as their buttons fit: Discord allows five rows
const isPick = (e) => e.entry_type === 'pick';
const key = (e) => `${e.player_fullName}|${e.team_name}`.toLowerCase();

/** Players best first, each listed once even if the block has them twice. */
export function blockPlayers(entries) {
  const seen = new Map();
  for (const e of entries) {
    if (isPick(e) || !e.player_fullName) continue;
    const prev = seen.get(key(e));
    if (!prev || (!prev.portraitId && e.portraitId)) seen.set(key(e), e);
  }
  return [...seen.values()].sort((a, b) => (b.player_ovr ?? 0) - (a.player_ovr ?? 0));
}

/** The featured player, the ones pictured under them, and how many are left over. */
function lineup(entries, star = null) {
  const players = blockPlayers(entries);
  const lead = star ? players.find((e) => key(e) === key(star)) ?? star : players[0] ?? null;
  const rest = players.filter((e) => e !== lead), shown = rest.slice(0, ALSO);
  return { lead, shown, more: rest.length - shown.length };
}

// The position tells the Vault which player is meant when two share a name.
const button = (e) => {
  const name = e.player_fullName.length > 70 ? `${e.player_fullName.slice(0, 69)}…` : e.player_fullName;
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel([name, e.player_ovr].filter((v) => v != null).join(' · '))
    .setURL(`${playerUrl(e.player_fullName)}${e.player_position ? `?pos=${encodeURIComponent(e.player_position)}` : ''}`);
};
const rows = (buttons, size) => Array.from({ length: Math.ceil(buttons.length / size) }, (_, i) =>
  new ActionRowBuilder().addComponents(buttons.slice(i * size, (i + 1) * size)));

/** Buttons in the poster's order: the featured player, then the grid, two across when they fit. */
export function posterButtons(entries, star = null) {
  const { lead, shown } = lineup(entries, star);
  return lead ? [...rows([button(lead)], 1), ...rows(shown.map(button), shown.length > 8 ? 3 : 2)] : [];
}

// How the others are laid out beside the featured card: [most players, across, card width].
const GRIDS = [[1, 1, 540], [4, 2, 266], [6, 3, 250], [ALSO, 4, 184]];
const LEFT = 58, TOP = 182, LEAD = 554, TALL = LEAD * 1.4, GRID = 654, ROOM = 1446 - GRID;

/** Picks in rows across the bottom. */
function pickRows(picks, c, y) {
  let x = LEFT, row = 0;
  const drawn = picks.slice(0, 10).map((e) => {
    const name = e.pick_label || 'Pick', note = e.pick_notes ? String(e.pick_notes).slice(0, 40) : '';
    const w = Math.ceil(Math.max(widthOf(text(name, 100, 200, 36, small(800, '#fff', 'start'))), note ? widthOf(text(note, 100, 200, 25, small(600, '#fff', 'start'))) : 0)) + 40;
    if (x + w > 1442) { x = LEFT; row += 1; }
    const svg = ticket(x, y + row * 84, w, 70, c.trim, name, { under: note });
    x += w + 14;
    return svg;
  });
  return { svg: drawn.join(''), height: picks.length ? (row + 1) * 84 + 10 : 0 };
}

/** @param o { team, owner, entries, star } — `star` is the entry to feature (default: the best player) */
export async function renderTradeBlockPoster({ team, owner = null, entries, star = null }) {
  const c = teamFacts(team), { lead, shown, more } = lineup(entries, star), bottom = lead ? TOP + TALL + 24 : TOP;
  const picks = pickRows(entries.filter(isPick), c, bottom), H = Math.max(820, bottom + picks.height + 26 + (more ? 44 : 0));
  const [, across, w] = GRIDS.find(([most]) => shown.length <= most), down = Math.ceil(shown.length / across);
  const gapX = across > 1 ? Math.min(26, (ROOM - across * w) / (across - 1)) : 0, gapY = Math.min(26, down > 1 ? (TALL - down * w * 1.4) / (down - 1) : 0);
  const from = TOP + (TALL - down * w * 1.4 - (down - 1) * gapY) / 2, side = GRID + (ROOM - across * w - (across - 1) * gapX) / 2;
  const on = { team: { team_name: team } };
  const cards = await Promise.all([
    lead ? miniCard(lead, LEFT, TOP, LEAD, 'lead', on) : '',
    ...shown.map((e, i) => miniCard(e, side + (i % across) * (w + gapX), from + Math.floor(i / across) * (w * 1.4 + gapY), w, `p${i}`, on)),
  ]);
  return toJpeg(page(H, c, c, `${arena(c, `M20 20H1480V${H - 20}H20Z`, 20, 20, 1460, 400, 0.5, 'bg')}${slab('On the block', 60, 136, 104, 800, { anchor: 'start' })}
    ${edgedLogo(c, 1330, 44, 110, 98, 'logo')}${label(c.teamName, 1306, owner ? 94 : 106, 30, c.soft, 5, 440, 'end')}${owner ? fitted(owner, 1302, 132, 32, 430, small(600, '#DDE2EA', 'end')) : ''}
    ${!shown.length ? edgedLogo(c, 790, 330, 520, 460, 'big') : ''}${cards.join('')}${picks.svg}
    ${more ? text(`and ${more} more player${more === 1 ? '' : 's'}`, 1442, H - 46, 34, small(700, '#FFFFFF', 'end')) : ''}`), 1500);
}
