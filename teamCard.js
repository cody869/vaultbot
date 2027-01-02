// teamCard.js — the /team graphic. `data` is getTeamOverview() from vault.js.

import {
  div, INNER, PAD, PANEL, QUIET, LINE, teamLook, loadFaces, tile, devText, img, oneLine, wide, fitWide, quiet, heading, fact, renderWide,
} from './wideCard.js';

const COL = (INNER - 32) / 2;
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

function playerRow(r, photo, look) {
  return div({ alignItems: 'center', height: 62, borderTop: LINE }, [
    tile(photo, r.player_fullName, 61, look),
    div({ flexDirection: 'column', flex: 1, marginLeft: 14 }, [
      oneLine(r.player_fullName, COL - 61 - 14 - 54, { fontSize: 17 }),
      div({ marginTop: 3 }, [
        quiet(r.player_position ?? '?', { fontSize: 14 }),
        devText(r.player?.player_devTrait, 14, { marginLeft: 10 }),
      ].filter(Boolean)),
    ]),
    wide(r.player_ovr, 24),
  ]);
}

const TONE = { W: '#4FCB7F', L: '#F0716C', T: '#F2C94C' };
const gameRow = (g) => div({ alignItems: 'center', height: 38, borderTop: LINE, fontSize: 16 }, [
  div({ width: 78, color: QUIET, fontSize: 15 }, `Week ${g.week}`),
  div({ width: 26, color: TONE[g.result] }, g.result),
  oneLine(`${g.home ? 'vs' : 'at'} ${g.opponent}`, 160),
  div({ flex: 1, justifyContent: 'flex-end' }, `${g.us}–${g.them}`),
]);

/** "Washington Commanders" -> ["Washington", "Commanders"] */
const splitTeam = (name) => { const i = name.lastIndexOf(' '); return i < 0 ? ['', name] : [name.slice(0, i), name.slice(i + 1)]; };

/** @returns {Promise<Buffer>} PNG */
export async function renderTeamCard(data) {
  const { teamName, owner, record, block = [], cap, recent = [], power } = data;
  const top = data.roster.filter((r) => r.player_ovr != null).slice(0, 6);
  const [look, faces] = await Promise.all([teamLook(teamName), loadFaces(top.map((r) => r.player))]);

  const [city, nick] = splitTeam(teamName);
  const rec = record ? `${record.wins ?? 0}-${record.losses ?? 0}${record.ties ? `-${record.ties}` : ''}` : null;
  const pf = num(record?.points_for), pa = num(record?.points_against), to = num(record?.to_diff), space = num(cap?.cap_ecs2026);
  const facts = [
    power?.rank != null ? fact('Power rank', `#${power.rank}`) : null,
    record?.seed ? fact('Conference seed', `#${record.seed}`) : null,
    pf != null ? fact('Points a game', pf.toFixed(1)) : null,
    pa != null ? fact('Allowed a game', pa.toFixed(1)) : null,
    to != null ? fact('Turnover margin', to > 0 ? `+${to}` : to) : null,
    space != null ? fact('Cap space', `$${space}M`) : null,
  ].filter(Boolean);

  const offers = block.map((e) => (e.entry_type === 'pick'
    ? [e.pick_label ?? 'Pick', '']
    : [e.player_fullName, `${e.player_position ?? '?'} ${e.player_ovr ?? ''}`.trim()]));
  const shown = offers.slice(0, offers.length > 4 ? 3 : 4);

  return renderWide([
    div({ height: 212, background: look.field, color: look.on, position: 'relative', overflow: 'hidden' }, [
      look.logo ? img(look.logo, 330, 330, { position: 'absolute', right: -40, top: -59, opacity: 0.24 }) : null,
      div({ position: 'absolute', left: PAD, top: 0, width: INNER, height: 212, justifyContent: 'space-between', alignItems: 'center' }, [
        div({ flexDirection: 'column' }, [
          city ? div({ fontSize: 24, marginBottom: 5 }, city) : null,
          wide(nick.toUpperCase(), fitWide(nick.toUpperCase(), rec ? 500 : INNER, 62)),
          owner ? oneLine(owner, 460, { fontSize: 19, marginTop: 12 }) : null,
        ].filter(Boolean)),
        rec ? div({ flexDirection: 'column', alignItems: 'flex-end' }, [
          wide(rec, 58),
          record.season != null ? div({ fontSize: 17, marginTop: 9 }, `Season ${record.season}`) : null,
        ].filter(Boolean)) : null,
      ].filter(Boolean)),
    ].filter(Boolean)),
    facts.length ? div({ background: PANEL, padding: `18px ${PAD}px` }, facts) : null,
    div({ justifyContent: 'space-between', padding: `26px ${PAD}px ${PAD}px` }, [
      div({ width: COL, flexDirection: 'column' }, [
        heading('Top players'),
        ...(top.length ? top.map((r, i) => playerRow(r, faces[i], look)) : [quiet('No roster on file')]),
      ]),
      div({ width: COL, flexDirection: 'column' }, [
        ...(recent.length ? [heading('Last five'), ...recent.slice(0, 5).map(gameRow), div({ height: 24 }, [])] : []),
        heading('On the trade block'),
        ...(shown.length
          ? shown.map(([name, note]) => div({ borderTop: LINE, height: 34, alignItems: 'center', justifyContent: 'space-between' }, [
            oneLine(name, COL - 90, { fontSize: 16 }), quiet(note)]))
          : [quiet('Nobody right now')]),
        offers.length > shown.length ? quiet(`and ${offers.length - shown.length} more`, { marginTop: 4 }) : null,
      ].filter(Boolean)),
    ]),
  ].filter(Boolean));
}
