// tradeCard.js — the "Trade Approved" graphic: what each team receives.
//
// The best player a team gets is its card; with no player coming, its best pick
// is. Everything else it gets is listed beside that.

import { text, label, small, slab, fitted, arena, edgedLogo, page, ticket, miniCard, pickCard, facts, teamFacts, toJpeg } from './collectorCard.js';

const CARD = 360, TOP = 292, STEP = 88;

/** "Current R1 (via Indianapolis Colts)" -> { main: "Current R1", via: "via Indianapolis Colts" } */
export function splitPick(raw) {
  const m = /^(.*?)\s*\((via .+)\)\s*$/i.exec(String(raw));
  return m ? { main: m[1], via: m[2] } : { main: String(raw), via: null };
}

/** What a pick's card says. "Future R2.25" is round 2, pick 25. */
export function pickFacts(raw) {
  const { main, via } = splitPick(raw), m = /^(\w+)\s+R(\d+)(?:\.(\d+))?$/.exec(main);
  const badge = via ? `Via ${via.split(' ').pop()}` : m?.[3] ? `Pick ${Number(m[3])}` : 'Draft pick';
  return m ? { round: `R${m[2]}`, first: m[1], last: `Round ${m[2]}`, badge } : { round: null, first: '', last: main, badge };
}

/** The player or pick on the card, and the rest for the list. */
export function arrange({ players, picks }) {
  const ranked = [...players].sort((a, b) => (Number(b.player?.player_ovr) || 0) - (Number(a.player?.player_ovr) || 0));
  if (ranked.length) return { lead: ranked[0], rest: ranked.slice(1), picks };
  // Lowest round first, and this season's before a future one.
  const worth = (raw) => Number(pickFacts(raw).round?.slice(1) ?? 99) * 2 + /^future/i.test(raw);
  const best = picks.reduce((b, raw, i) => (b < 0 || worth(raw) < worth(picks[b]) ? i : b), -1);
  return { pick: picks[best], rest: [], picks: picks.filter((_, i) => i !== best) };
}

/**
 * @param {object} trade  TradeSubmission row
 * @param {object[]} sides  two of { team, players: [{ name, player|null }], picks: [label] },
 *   each holding what that team RECEIVES
 * @returns {Promise<Buffer>} JPEG
 */
export async function renderTradeCard(trade, sides) {
  const teams = sides.map((s) => teamFacts(s.team)), got = sides.map(arrange);
  const votes = Array.isArray(trade.votes) ? trade.votes : [];
  const count = (v) => votes.filter((x) => x.vote === v).length;
  const note = [trade.season_number != null ? `Season ${trade.season_number}` : null, votes.length ? `Vote ${count('approve')}–${count('reject')}` : null].filter(Boolean).join('  ·  ');
  const most = Math.max(...got.map((g) => g.rest.length + g.picks.length));
  const H = Math.max(TOP + CARD * 1.4 + 46, TOP + most * STEP + 36);

  const halves = await Promise.all(got.map(async (g, s) => {
    const c = teams[s], x = s ? 796 : 50, listed = g.rest.length + g.picks.length;
    // With nothing to list, the card takes the middle of its half.
    const at = listed ? x : x + 150, size = [at, TOP, CARD, `c${s}`];
    // No recap art here: it would show him in the uniform he is leaving.
    const card = g.lead ? await miniCard({ player_fullName: g.lead.name, ...g.lead.player }, ...size, { team: { team_name: sides[s].team }, art: false })
      : g.pick ? pickCard(pickFacts(g.pick), sides[s].team, ...size) : text('Nothing', x + 4, TOP + 40, 40, small(600, '#DDE2EA', 'start'));
    const line = (i) => [x + CARD + 16, TOP + 4 + i * STEP, s ? 282 : 272, 76];
    return `${edgedLogo(c, x, 176, 104, 92, `h${s}`)}${slab(c.badge, x + 122, 232, 56, 430, { anchor: 'start' })}${label('receive', x + 124, 266, 26, c.soft, 6, 260, 'start')}${card}
      ${g.rest.map(({ name, player: p }, i) => ticket(...line(i), facts(p ?? {}).trim, name, { under: [p?.player_position, p?.player_age != null ? `age ${p.player_age}` : null].filter(Boolean).join(', ') || 'Player', right: p?.player_ovr ?? '' })).join('')}
      ${g.picks.map((raw, i) => { const { main, via } = splitPick(raw); return ticket(...line(g.rest.length + i), c.trim, main, { under: via ?? '' }); }).join('')}`;
  }));
  const [a, b] = teams;
  return toJpeg(page(H, a, b, `${arena(a, `M20 20H786L726 ${H - 20}H20Z`, 20, 20, 766, 420, 0.5, 'l')}${arena(b, `M786 20H1480V${H - 20}H726Z`, 720, 20, 760, 420, 0.5, 'r')}<path d="M786 20L726 ${H - 20}" stroke="#fff" stroke-width="5"/>
    <path d="M340 20H1160L1112 124H388Z" fill="#07090C" stroke="#fff" stroke-width="4"/>${slab('Trade approved', 750, 99, 74, 640)}
    ${note ? `<path d="M570 124H930L908 162H592Z" fill="#fff"/>${fitted(note, 750, 153, 30, 300, small(700, '#07090C'))}` : ''}${halves.join('')}`), 1500);
}
