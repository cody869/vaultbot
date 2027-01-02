// tradeBlockCard.js — the poster tradeBlockWatcher.js posts when a star is
// listed. (/tradeblock answers with the text list, tradeBlockEmbed.)
//
//   renderTradeBlockPoster  one team's block, its best (or newest) player up front
//   posterButtons           one button per pictured player, opening their Vault page
//
// `entries` are getTradeBlock() rows from vault.js.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { splitName } from './playerCard.js';
import { playerUrl } from './embeds.js';
import {
  div, WIDE, PAD, INNER, QUIET, teamLook, loadFaces, tile, devTag, devText, img, oneLine, wide, fitWide, quiet, heading,
} from './wideCard.js';
import { renderStage, wallScene, wallFront, standIn, playerFoil, teamFoil, RAISED, SHADED, GLASS } from './stage.js';

const COL = (INNER - 20) / 2, ROW = 74;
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

const facts = (e) => [e.player_position, e.player_age != null ? `age ${e.player_age}` : null].filter(Boolean).join(', ');

const playerRow = (e, photo, look) => div({ ...GLASS, borderLeft: `4px solid ${playerFoil(e.player_devTrait).bar}`, alignItems: 'center', height: ROW, width: COL, marginBottom: 10 }, [
  tile(photo, e.player_fullName, ROW - 1, look),
  div({ flexDirection: 'column', flex: 1, marginLeft: 13 }, [
    oneLine(e.player_fullName, COL - ROW - 13 - 66, { fontSize: 18 }),
    div({ marginTop: 4 }, [
      quiet(facts(e), { fontSize: 14 }),
      devText(e.player_devTrait, 14, { marginLeft: 10 }),
    ].filter(Boolean)),
  ]),
  wide(e.player_ovr ?? '—', 26, { marginRight: 14 }),
]);

const grid = (cells) => div({ flexWrap: 'wrap', justifyContent: 'space-between' }, cells);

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

/** @param o { team, owner, entries, star } — `star` is the entry to feature (default: the best player) */
export async function renderTradeBlockPoster({ team, owner = null, entries, star = null }) {
  const picks = entries.filter(isPick), { lead, shown, more } = lineup(entries, star);
  const [look, [photo, ...faces]] = await Promise.all([teamLook(team), loadFaces([lead, ...shown])]);
  const H = lead ? 560 : 400, PHOTO = 482, textW = 400;
  const foil = lead ? playerFoil(lead.player_devTrait) : teamFoil(look);
  const [first, last] = lead ? splitName(lead.player_fullName) : ['', ''];
  const at = (left, top) => ({ position: 'absolute', left, top, color: '#FFFFFF', ...RAISED });

  const hero = div({ height: H, padding: PAD, color: '#FFFFFF', flexDirection: 'column', justifyContent: 'flex-end' }, [
    div({ alignItems: 'center', marginBottom: lead ? 14 : 0 }, [
      look.logo ? img(look.logo, 32, 32, { marginRight: 10 }) : null,
      div({ fontSize: 19, ...SHADED }, [look.nick, owner].filter(Boolean).join('  ·  ')),
    ].filter(Boolean)),
    ...(lead ? [
      first ? div({ fontSize: 28, marginBottom: 4, ...SHADED }, first) : null,
      wide(last.toUpperCase(), fitWide(last.toUpperCase(), textW, 62), RAISED),
      div({ alignItems: 'flex-end', marginTop: 20 }, [
        wide(lead.player_ovr ?? '—', 78, RAISED),
        div({ flexDirection: 'column', marginLeft: 16, alignItems: 'flex-start' }, [
          devTag(lead.player_devTrait),
          div({ fontSize: 17, marginTop: 8, marginBottom: 3, ...SHADED }, facts(lead)),
        ].filter(Boolean)),
      ]),
    ] : []),
  ].filter(Boolean));

  return renderStage([
    hero,
    shown.length ? div({ flexDirection: 'column', padding: `24px ${PAD}px 0` }, [
      heading('Also available'),
      grid(shown.map((e, i) => playerRow(e, faces[i], look))),
      more > 0 ? quiet(`and ${more} more`, { marginTop: 4 }) : null,
    ].filter(Boolean)) : null,
    picks.length ? div({ flexDirection: 'column', padding: `24px ${PAD}px 0` }, [
      heading('Picks'),
      div({ flexWrap: 'wrap' }, picks.slice(0, 10).map((e) => div({ ...GLASS, padding: '10px 15px', marginRight: 10, marginBottom: 10, fontSize: 17 }, [
        div({}, e.pick_label || 'Pick'), e.pick_notes ? div({ color: QUIET, marginLeft: 8 }, String(e.pick_notes).slice(0, 40)) : null,
      ].filter(Boolean)))),
    ]) : null,
    div({ height: PAD - 4 }, []),
  ].filter(Boolean), {
    floor: H - 3,
    scene: wallScene({ height: H, areas: [{ look, foil, from: 0, to: WIDE, light: 560 }] }),
    front: wallFront({ height: H, foils: [foil], foot: 0.7 }),
    // The headline stands behind the player.
    behind: [
      look.logo && photo ? img(look.logo, 560, 560, { position: 'absolute', left: 330, top: 30, opacity: 0.18 }) : null,
      wide('ON THE', 86, at(PAD, 24)),
      wide('BLOCK', fitWide('BLOCK', INNER, 188), at(PAD, 106)),
    ].filter(Boolean),
    figures: [lead ? standIn(photo, look, foil, { x: 318, y: H - PHOTO, size: PHOTO, side: -1 }) : null],
  });
}
