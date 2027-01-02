// tradeBlockCard.js — the trade block graphics.
//
//   renderTradeBlockPoster  one team's block, its best (or newest) player up front
//   renderTradeBlockBoard   the whole league's top names
//
// `entries` are getTradeBlock() rows from vault.js.

import { splitName } from './playerCard.js';
import {
  div, WIDE, PAD, INNER, BG, PANEL, QUIET, LINE, SHIELD, teamLook, loadFaces, tile, cutout, devTag, devText, img, oneLine, wide, fitWide, quiet, heading, renderWide,
} from './wideCard.js';
import { loadLogoDataUri } from './cardKit.js';

const COL = (INNER - 28) / 2, ROW = 66;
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

const playerRow = (e, photo, look, team = null) => div({ alignItems: 'center', height: ROW, width: COL, borderTop: LINE }, [
  tile(photo, e.player_fullName, ROW - 1, look),
  div({ flexDirection: 'column', flex: 1, marginLeft: 14 }, [
    oneLine(e.player_fullName, COL - ROW - 14 - 52, { fontSize: 18 }),
    div({ marginTop: 4 }, [
      quiet([team, facts(e)].filter(Boolean).join('  ·  '), { fontSize: 14 }),
      devText(e.player_devTrait, 14, { marginLeft: 10 }),
    ].filter(Boolean)),
  ]),
  wide(e.player_ovr ?? '—', 25),
]);

const grid = (cells) => div({ flexWrap: 'wrap', justifyContent: 'space-between' }, cells);

/** @param o { team, owner, entries, star } — `star` is the entry to feature (default: the best player) */
export async function renderTradeBlockPoster({ team, owner = null, entries, star = null }) {
  const players = blockPlayers(entries), picks = entries.filter(isPick);
  const lead = star ? players.find((e) => key(e) === key(star)) ?? star : players[0];
  const rest = players.filter((e) => e !== lead), shown = rest.slice(0, 8);
  const [look, [photo, ...faces]] = await Promise.all([teamLook(team), loadFaces([lead, ...shown])]);
  const PHOTO = 380, H = 470, textW = 400;
  const [first, last] = lead ? splitName(lead.player_fullName) : ['', ''];

  const hero = div({ height: lead ? H : 200, background: look.field, color: look.on, position: 'relative', overflow: 'hidden' }, [
    look.logo ? img(look.logo, 430, 430, { position: 'absolute', right: -40, top: 20, opacity: 0.16 }) : null,
    lead ? div({ position: 'absolute', right: 0, bottom: 0 }, [cutout(photo, lead.player_fullName, PHOTO, look)]) : null,
    div({ position: 'absolute', left: PAD, top: PAD, flexDirection: 'column' }, [
      wide('ON THE BLOCK', fitWide('ON THE BLOCK', INNER, 92)),
      div({ alignItems: 'center', marginTop: 14 }, [
        look.logo ? img(look.logo, 34, 34, { marginRight: 10 }) : null,
        div({ fontSize: 19 }, [look.nick, owner].filter(Boolean).join('  ·  ')),
      ].filter(Boolean)),
    ]),
    lead ? div({ position: 'absolute', left: PAD, bottom: PAD, width: textW, flexDirection: 'column' }, [
      first ? div({ fontSize: 28, marginBottom: 4 }, first) : null,
      wide(last.toUpperCase(), fitWide(last.toUpperCase(), textW, 62)),
      div({ alignItems: 'flex-end', marginTop: 22 }, [
        wide(lead.player_ovr ?? '—', 76),
        div({ flexDirection: 'column', marginLeft: 14, alignItems: 'flex-start' }, [
          devTag(lead.player_devTrait),
          div({ fontSize: 17, marginTop: 8, marginBottom: 2 }, facts(lead)),
        ].filter(Boolean)),
      ]),
    ].filter(Boolean)) : null,
  ].filter(Boolean));

  return renderWide([
    hero,
    shown.length ? div({ flexDirection: 'column', padding: `26px ${PAD}px 0` }, [
      heading('Also available'),
      grid(shown.map((e, i) => playerRow(e, faces[i], look))),
      rest.length > shown.length ? quiet(`and ${rest.length - shown.length} more`, { marginTop: 10 }) : null,
    ].filter(Boolean)) : null,
    picks.length ? div({ flexDirection: 'column', padding: `26px ${PAD}px 0` }, [
      heading('Picks'),
      div({ flexWrap: 'wrap' }, picks.slice(0, 10).map((e) => div({ background: PANEL, padding: '9px 14px', marginRight: 10, marginBottom: 8, fontSize: 17 }, [
        div({}, e.pick_label || 'Pick'), e.pick_notes ? div({ color: QUIET, marginLeft: 8 }, String(e.pick_notes).slice(0, 40)) : null,
      ].filter(Boolean)))),
    ]) : null,
    div({ height: PAD }, []),
  ].filter(Boolean));
}

export async function renderTradeBlockBoard(entries) {
  const players = blockPlayers(entries), picks = entries.filter(isPick), shown = players.slice(0, 16);
  const teams = new Set(entries.map((e) => e.team_name).filter(Boolean));
  const names = [...new Set(shown.map((e) => e.team_name))];
  const [faces, looks, shield] = await Promise.all([loadFaces(shown), Promise.all(names.map(teamLook)), loadLogoDataUri(SHIELD).catch(() => null)]);
  const lookOf = Object.fromEntries(names.map((n, i) => [n, looks[i]]));
  const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  return renderWide([
    div({ padding: PAD, justifyContent: 'space-between', alignItems: 'center', background: BG, width: WIDE }, [
      div({ flexDirection: 'column' }, [
        wide('ON THE BLOCK', 48),
        quiet(`${[players.length ? count(players.length, 'player') : null, picks.length ? count(picks.length, 'pick') : null].filter(Boolean).join(' and ')} from ${count(teams.size, 'team')}`, { fontSize: 18, marginTop: 11 }),
      ]),
      shield ? img(shield, 78, 72) : null,
    ].filter(Boolean)),
    div({ flexDirection: 'column', padding: `0 ${PAD}px ${PAD}px` }, [
      grid(shown.map((e, i) => playerRow(e, faces[i], lookOf[e.team_name], lookOf[e.team_name].nick))),
      players.length > shown.length ? quiet(`and ${players.length - shown.length} more on the Vault`, { marginTop: 14 }) : null,
    ].filter(Boolean)),
  ]);
}
