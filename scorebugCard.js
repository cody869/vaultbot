// scorebugCard.js — the final score graphic, drawn 1500 wide in the /player card's style.
//
//   regular season   a scoreboard: winner on top, loser below, top performers beside them
//   playoffs         the winner's best player next to the score, titled with the round's name
//
//   const png = await renderScorebugCard({
//     week: 5,
//     teamA: { abbr: 'NE',  score: 27, record: '3-1' },   // the winner
//     teamB: { abbr: 'JAX', score: 20, record: '2-2' },
//     contributors: [{ name, team, line }],               // regular season, 0 to 3
//     round: 'Super Bowl',                                // playoffs only
//     performers: { star: { name, line, player, art }, second: { name, line }, other: { name, line } },
//   });
//
// scorebugHelper.js's getCardDetails() gives everything after the two teams.
// Anything missing is left out: with no photo of the star, the team's logo takes that place.

import { mix, draw } from './svgKit.js';
import { facts, text, fitted, label, small, slab, arena, edgedLogo, portrait, cropArt } from './collectorCard.js';

const W = 1500, WHITE = '#FFFFFF', INK = '#07090C';
const cut = (x, y, w, h, q) => `M${x + q} ${y}H${x + w - q}L${x + w} ${y + q}V${y + h - q}L${x + w - q} ${y + h}H${x + q}L${x} ${y + h - q}V${y + q}Z`;
const look = ({ abbr }) => facts({ player_devTrait: 'Normal' }, { team_abbrName: abbr });

/** The cut-corner frame, its line running from the winner's colour into the loser's. */
const page = (H, a, b, inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs><linearGradient id="rim" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${W}" y2="0"><stop offset=".47" stop-color="${a.trim}"/><stop offset=".53" stop-color="${b.trim}"/></linearGradient>
  <clipPath id="page"><path d="${cut(20, 20, W - 40, H - 40, 30)}"/></clipPath></defs><rect width="${W}" height="${H}"/>
  <g clip-path="url(#page)"><rect width="${W}" height="${H}" fill="${INK}"/>${inner}</g><path d="${cut(12, 12, W - 24, H - 24, 34)}" fill="none" stroke="url(#rim)" stroke-width="5"/></svg>`;

function scoreboard({ week, teamA, teamB, contributors }) {
  const a = look(teamA), b = look(teamB), people = (contributors ?? []).slice(0, 3);
  const edge = people.length ? 950 : 1180, tie = teamA.score === teamB.score; // where the two rows end
  const row = (c, t, y, key) => {
    const won = tie || key === 'a', main = won ? WHITE : '#D5DAE2';
    return `<rect x="20" y="${y}" width="${edge - 20}" height="220" fill="${mix(c.team, '#03070A', won ? 0.35 : 0.72)}"/><path d="M${edge - 310} ${y}H${edge}V${y + 220}H${edge - 390}Z" opacity=".28"/>
      ${edgedLogo(c, 54, y + 22, 200, 176, key)}${slab(c.badge, 290, y + 120, 84, edge - 560, { anchor: 'start', fill: main })}
      ${t.record ? text(t.record, 292, y + 174, 40, small(700, won ? WHITE : '#C3CAD4', 'start')) : ''}${fitted(t.score, edge - 135, y + 180, 200, 230, { fill: won ? WHITE : '#A9B1BD' })}`;
  };
  const title = week != null ? `Week ${week}` : '';
  const side = people.length
    ? `${label('Final', 984, 68, 28, WHITE, 6, 200, 'start')}${label(title, 1450, 68, 26, '#C3CAD4', 4, 240, 'end')}<rect x="984" y="88" width="466" height="3" fill="#fff" opacity=".25"/>
      ${people.map((p, i) => {
        const y = 104 + i * 118 + (3 - people.length) * 30, c = look({ abbr: p.team });
        return `${edgedLogo(c, 984, y + 16, 84, 74, `p${i}`)}${fitted(p.name, 1092, y + 48, 42, 360, small(800, WHITE, 'start'))}${fitted(p.line, 1092, y + 88, 32, 360, small(600, '#DDE2EA', 'start'))}`;
      }).join('')}`
    : `${label('Final', 1330, 232, 42, WHITE, 8, 250)}${label(title, 1330, 286, 30, '#C3CAD4', 4, 250)}`;
  return page(480, a, b, `${row(a, teamA, 20, 'a')}${row(b, teamB, 240, 'b')}<rect x="20" y="237" width="${edge - 20}" height="6" fill="#fff"/><rect x="${edge - 3}" y="20" width="6" height="440" fill="#fff"/>${side}`);
}

async function playoff({ round, teamA, teamB, performers = {} }) {
  const a = look(teamA), b = look(teamB), { star, second, other } = performers;
  const hero = star && facts(star.player ?? { player_fullName: star.name }, { team_abbrName: teamA.abbr });
  const scene = star?.art ? await cropArt(star.art).catch((err) => console.error(`[SCOREBUG] recap art unusable: ${err.message}`)) : null;
  const photo = !scene && star?.player ? await portrait(hero) : null;
  const left = 'M20 20H1070L984 780H20Z', right = 'M1070 20H1480V780H984Z';
  const figure = scene
    ? `<defs><linearGradient id="fade"><stop offset=".7" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient><mask id="soft"><rect x="20" y="20" width="620" height="760" fill="url(#fade)"/></mask></defs>
      <image href="${scene}" x="20" y="20" width="620" height="760" preserveAspectRatio="xMidYMin slice" mask="url(#soft)"/>`
    : photo ? `<image href="${photo}" x="-20" y="120" width="660" height="660"/>` : edgedLogo(a, 77, 180, 480, 420, 'h');
  const box = (p, x, w) => (p ? `<path d="${cut(x, 668, w, 88, 14)}" fill="#05070A" opacity=".72"/>${fitted(p.name, x + w / 2, 706, 34, w - 24)}${fitted(p.line, x + w / 2, 741, 28, w - 24, small(600, '#DDE2EA'))}` : '');
  const gold = round === 'Super Bowl' ? '#F9C23C' : WHITE;
  return page(800, a, b, `${arena(a, left, 20, 20, 1070, 440, 0.08, 'a')}${arena(b, right, 980, 20, 500, 400, 0.55, 'b')}
    ${scene ? '' : `<g opacity=".16">${edgedLogo(a, 430, 130, 640, 560, 'w')}</g>`}${figure}
    <defs><linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset=".6" stop-color="${a.dark}" stop-opacity="0"/><stop offset="1" stop-color="${a.dark}"/></linearGradient></defs><path d="${left}" fill="url(#ground)"/>
    ${star ? `<path d="M44 658L74 628H560L590 658V756H44Z" fill="${a.dark}" stroke="${hero.trim}" stroke-width="4"/>${slab(star.name, 317, 690, 50, 490)}${fitted(star.line, 317, 737, 34, 500, small(700, WHITE))}` : ''}
    ${edgedLogo(a, 622, 190, 110, 97, 'l')}${slab(a.badge, 750, 262, 74, 250, { anchor: 'start' })}${fitted(teamA.score, 812, 560, 320, 370)}${teamA.record ? text(teamA.record, 812, 622, 42, small(700, WHITE)) : ''}
    <path d="M1070 20L984 780" stroke="#fff" stroke-width="6"/>${edgedLogo(b, 1180, 180, 170, 150, 'r')}${fitted(teamB.score, 1262, 506, 190, 330, { fill: '#C3CAD4' })}
    ${slab(b.badge, 1254, 574, 46, 340, { fill: '#DDE2EA' })}${teamB.record ? text(teamB.record, 1250, 622, 36, small(700, '#C3CAD4')) : ''}
    ${box(second, 626, 348)}${box(other, 1032, 418)}
    <path d="M330 20H1170L1118 128H382Z" fill="#05070A" stroke="${gold}" stroke-width="4"/>${slab(round, 750, 103, 80, 690)}<path d="M634 128H866L842 166H658Z" fill="${gold}"/>${label('Final', 753, 156, 25, INK, 6, 170)}`);
}

/** @returns {Promise<Buffer>} PNG bytes */
export async function renderScorebugCard(game) {
  return draw(game.round ? await playoff(game) : scoreboard(game), W).asPng();
}
