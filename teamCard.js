// teamCard.js — the /team graphic. `data` is getTeamOverview() from vault.js.

import { text, fitted, label, small, slab, arena, edgedLogo, page, ticket, miniCard, teamFacts, toJpeg } from './collectorCard.js';

const QUIET = '#DDE2EA', TOP = 5;
const TONE = { W: '#4FCB7F', L: '#F0716C', T: '#F2C94C' };
const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

const tile = (c, [title, value], i) => {
  const x = 1076 + (i % 2) * 194, y = 52 + Math.floor(i / 2) * 102;
  return `<path d="M${x + 14} ${y}H${x + 182}V${y + 78}L${x + 168} ${y + 92}H${x}V${y + 14}Z" fill="#000" fill-opacity=".62" stroke="${c.trim}" stroke-width="3"/>${text(value, x + 91, y + 49, 46)}${text(title, x + 91, y + 78, 24, small(600, QUIET))}`;
};

const game = (g, i) => {
  const x = 50 + i * 142, mid = x + 65;
  return `<path d="M${x + 14} 872H${x + 130}V1026L${x + 116} 1040H${x}V886Z" fill="#000" fill-opacity=".62" stroke="${TONE[g.result]}" stroke-width="3"/>${text(g.result, mid, 922, 46, { fill: TONE[g.result] })}
    ${text(`${g.us}–${g.them}`, mid, 960, 32)}${fitted(`${g.home ? 'vs' : 'at'} ${g.opponent}`, mid, 993, 25, 118, small(600, QUIET))}${text(`Week ${g.week}`, mid, 1024, 24, small(600, '#AEB6C2'))}`;
};

/** @returns {Promise<Buffer>} JPEG */
export async function renderTeamCard(data) {
  const { teamName, owner, record, block = [], cap, recent = [], power } = data;
  const c = teamFacts(teamName), top = data.roster.filter((r) => r.player_ovr != null).slice(0, TOP);
  const cards = await Promise.all(top.map((r, i) => miniCard({ player_fullName: r.player_fullName, player_position: r.player_position, player_ovr: r.player_ovr, ...r.player }, 48 + i * 283, 412, 272, `p${i}`, { team: { team_name: teamName } })));

  const city = teamName.endsWith(` ${c.badge}`) ? teamName.slice(0, -c.badge.length - 1) : '';
  const pf = num(record?.points_for), pa = num(record?.points_against), to = num(record?.to_diff), space = num(cap?.cap_ecs2026);
  const tiles = [
    record ? ['Record', `${record.wins ?? 0}-${record.losses ?? 0}${record.ties ? `-${record.ties}` : ''}`] : null,
    power?.rank != null ? ['Power rank', `#${power.rank}`] : null,
    pf != null ? ['Points a game', pf.toFixed(1)] : null,
    pa != null ? ['Allowed a game', pa.toFixed(1)] : null,
    to != null ? ['TO margin', to > 0 ? `+${to}` : to] : null,
    space != null ? ['Cap space', `$${space}M`] : null,
  ].filter(Boolean);
  const under = [record?.season != null ? `Season ${record.season}` : null, record?.seed ? `#${record.seed} seed` : null].filter(Boolean).join('  ·  ');

  const offers = block.map((e) => (e.entry_type === 'pick' ? [e.pick_label ?? 'Pick', 'Pick'] : [e.player_fullName, `${e.player_position ?? '?'} ${e.player_ovr ?? ''}`.trim()]));
  const shown = offers.slice(0, offers.length > 6 ? 5 : 6);
  const spot = (i) => [790 + (i % 2) * 334, 872 + Math.floor(i / 2) * 58];
  const room = tiles.length ? 630 : 1020;

  return toJpeg(page(1090, c, c, `${arena(c, 'M20 20H1480V1070H20Z', 20, 20, 1460, 400, 0.4, 'bg')}<rect x="20" y="368" width="1460" height="702" fill="#05070A" opacity=".55"/>
    ${edgedLogo(c, 66, 58, 300, 262, 'logo')}${city ? label(city, 412, 106, 40, c.soft, 12, room, 'start') : ''}${slab(c.badge, 410, 210, 120, room, { anchor: 'start' })}
    ${under ? text(under, 412, 262, 36, small(700, '#FFFFFF', 'start')) : ''}${owner ? fitted(owner, 412, 308, 34, room, small(600, QUIET, 'start')) : ''}${tiles.map((t, i) => tile(c, t, i)).join('')}
    ${label('Top players', 50, 398, 28, c.soft, 5, 500, 'start')}${cards.join('') || text('No roster on file', 50, 450, 32, small(600, QUIET, 'start'))}
    ${label('Last five', 50, 850, 28, c.soft, 5, 400, 'start')}${recent.slice(0, 5).map(game).join('') || text('No games yet this season', 50, 904, 32, small(600, QUIET, 'start'))}
    ${label('On the trade block', 790, 850, 28, c.soft, 5, 600, 'start')}${shown.map(([name, note], i) => ticket(...spot(i), 318, 50, c.trim, name, { right: note })).join('') || text('Nobody right now', 790, 904, 32, small(600, QUIET, 'start'))}
    ${offers.length > shown.length ? text(`and ${offers.length - shown.length} more`, spot(5)[0] + 18, spot(5)[1] + 36, 30, small(600, QUIET, 'start')) : ''}`), 1500);
}
