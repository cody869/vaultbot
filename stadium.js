// stadium.js — the night stadium behind a player's portrait, in the team's colour.
// It is drawn to sit beside the recap art: floodlights, two decks of crowd, glowing ribbon boards.
// Thousands of pieces, so each team's is drawn once and then reused as a picture.

import { mix, draw } from './svgKit.js';

const W = 750, H = 1050;

/** The same "random" numbers every time, so a card never changes between posts. */
function dice(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
// Each level of the bowl is a curve: high at the card's edges, low in the middle.
const level = (edge, sag) => (x) => edge + sag * (1 - ((x - W / 2) / (W / 2)) ** 2);
const curve = (edge, sag) => `M0 ${edge}Q${W / 2} ${edge + sag * 2} ${W} ${edge}`;
const band = ([e1, s1], [e2, s2]) => `${curve(e1, s1)}V${e2}Q${W / 2} ${e2 + s2 * 2} 0 ${e2}Z`;

function scene(team) {
  const roll = dice(4711), bright = mix(team, '#FFFFFF', 0.28), pale = mix(team, '#FFFFFF', 0.72), deep = mix(team, '#03060B', 0.82), night = mix(team, '#020409', 0.93);

  // People: small marks along curved rows, gathered by colour so the drawing stays quick.
  const shades = [[mix(team, '#05080D', 0.78), 1], [mix(team, '#05080D', 0.6), 1], [mix(team, '#05080D', 0.35), 1], [team, 1], [pale, 0.6]];
  const people = shades.map(() => []);
  const deck = ([e1, s1], [e2, s2], rows) => {
    for (let r = 0; r < rows; r++) {
      const t = (r + 0.5) / rows, y = level(e1 + (e2 - e1) * t, s1 + (s2 - s1) * t), size = 2.5 + t * 1.3;
      for (let x = roll() * 5; x < W; x += size + 1 + roll() * 1.7) {
        const n = roll(), k = n < 0.4 ? 0 : n < 0.7 ? 1 : n < 0.89 ? 2 : n < 0.975 ? 3 : 4;
        people[k].push(`M${x.toFixed(1)} ${(y(x) + roll() * 3 - 1.5).toFixed(1)}l${(size * 0.5).toFixed(1)} ${(-size * 0.7).toFixed(1)}l${(size * 0.5).toFixed(1)} ${(size * 0.7).toFixed(1)}v${size.toFixed(1)}h${(-size).toFixed(1)}z`);
      }
    }
  };
  const roof = [392, 34], upper = [418, 38], ribbon = [504, 48], suites = [524, 50], lower = [560, 54], board = [664, 62], field = [690, 66];
  deck(upper, ribbon, 13);
  deck(lower, board, 14);

  // The lit boxes between the decks.
  const windows = Array.from({ length: 62 }, (_, i) => {
    const x = i * 12.3 + 2, on = roll();
    return on < 0.24 ? '' : `<rect x="${x}" y="${(level(534, 51)(x + 4)).toFixed(1)}" width="${on > 0.8 ? 9 : 5}" height="8" fill="${on > 0.55 ? '#EAF4FF' : bright}" opacity="${(0.25 + on * 0.6).toFixed(2)}"/>`;
  }).join('');
  const struts = Array.from({ length: 26 }, (_, i) => { const x = i * 30; return `M${x} ${level(...roof)(x).toFixed(1)}L${x + 15} ${(level(...upper)(x + 15) - 4).toFixed(1)}L${x + 30} ${level(...roof)(x + 30).toFixed(1)}`; }).join('');
  const neon = (at, wide) => `<path d="${curve(...at)}" stroke="${team}" stroke-width="${wide * 4.5}" opacity=".5" filter="url(#halo)"/><path d="${curve(...at)}" stroke="${mix(team, '#FFFFFF', 0.18)}" stroke-width="${wide}"/><path d="${curve(at[0] - wide * 0.15, at[1])}" stroke="${pale}" stroke-width="${wide * 0.3}"/>`;

  // Floodlight beams fanning down across the bowl.
  const beams = (x, y, angles) => angles.map(([a, spread, o]) => {
    const end = (d) => { const r = ((a + d) * Math.PI) / 180; return `${(x + Math.sin(r) * 620).toFixed(0)} ${(y + Math.cos(r) * 620).toFixed(0)}`; };
    return `<path d="M${x} ${y}L${end(-spread)}L${end(spread)}Z" fill="url(#beam${x < W / 2 ? 'L' : 'R'})" opacity="${o}"/>`;
  }).join('');
  // The fixture itself stays small, soft and half off the card; its light does the work.
  const bloom = (x, y, k) => `<ellipse cx="${x}" cy="${y}" rx="${190 * k}" ry="${150 * k}" fill="url(#flare)" opacity=".8"/>`;
  const lamps = (x, y) => `${bloom(x, y, 0.75)}<g transform="translate(${x} ${y}) rotate(-13) skewY(-5)" filter="url(#melt)">${[0, 1, 2, 3].map((j) => [0, 1, 2, 3, 4].map((i) =>
    `<rect x="${-30 + i * 12}" y="${-24 + j * 12}" width="10.4" height="10.4" rx="2.5" fill="#FFFFFF"/>`).join('')).join('')}</g>${bloom(x, y, 0.42)}`;
  const fan = (id, x, y) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${x}" cy="${y}" r="600"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".55"/><stop offset=".22" stop-color="${pale}" stop-opacity=".26"/><stop offset=".6" stop-color="${bright}" stop-opacity=".09"/><stop offset="1" stop-color="${team}" stop-opacity="0"/></radialGradient>`;
  const [lx, ly, rx, ry] = [34, 272, 712, 284];

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#020306"/><stop offset=".3" stop-color="${night}"/><stop offset=".5" stop-color="${deep}"/><stop offset=".75" stop-color="${mix(team, '#03060B', 0.72)}"/><stop offset="1" stop-color="${night}"/></linearGradient>
    <radialGradient id="flare"><stop offset="0" stop-color="#FFFFFF" stop-opacity=".75"/><stop offset=".35" stop-color="${pale}" stop-opacity=".32"/><stop offset="1" stop-color="${team}" stop-opacity="0"/></radialGradient>
    <radialGradient id="air" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${team}" stop-opacity=".62"/><stop offset="1" stop-color="${team}" stop-opacity="0"/></radialGradient>
    ${fan('beamL', lx, ly)}${fan('beamR', rx, ry)}<filter id="halo" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="9"/></filter><filter id="melt" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.1"/></filter><filter id="soft" filterUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><feGaussianBlur stdDeviation="7"/></filter></defs>
    <rect width="${W}" height="${H}" fill="url(#sky)"/><ellipse cx="375" cy="400" rx="375" ry="300" fill="url(#air)"/>
    <path d="${band(upper, field)}" fill="${mix(team, '#03060B', 0.88)}"/>${people.map((d, i) => `<path d="${d.join('')}" fill="${shades[i][0]}" opacity="${shades[i][1]}"/>`).join('')}
    <path d="${band(suites, lower)}" fill="#04070B"/>${windows}
    <g fill="none"><path d="${curve(...roof)}" stroke="${mix(team, '#05080D', 0.55)}" stroke-width="5"/><path d="${struts}" stroke="${mix(team, '#05080D', 0.6)}" stroke-width="2"/><path d="${curve(upper[0] - 4, upper[1])}" stroke="${mix(team, '#05080D', 0.45)}" stroke-width="3"/>
    ${neon([512, 49], 8)}${neon([672, 63], 9)}<path d="${curve(700, 68)}" stroke="${team}" stroke-width="3" opacity=".7"/></g>
    <ellipse cx="375" cy="800" rx="375" ry="110" fill="url(#air)" opacity=".6"/>
    <g filter="url(#soft)">${beams(lx, ly, [[8, 10, 0.7], [34, 11, 1], [60, 9, 0.85]])}${beams(rx, ry, [[-8, 10, 0.7], [-34, 11, 1], [-60, 9, 0.85]])}</g>${bloom(lx, ly, 0.8)}${lamps(rx, ry)}</svg>`;
}

const drawn = new Map();
/** The stadium as an SVG image 750×1050. `big` has the detail for a full-size card; `exact` is for one drawn at exactly that size. */
export function stadiumImage(team, big = true, exact = big) {
  const key = `${team}${big}`;
  if (!drawn.has(key)) {
    if (drawn.size > 24) drawn.clear(); // about 2 MB each at full size
    drawn.set(key, `data:image/png;base64,${draw(scene(team), big ? W * 2 : W).asPng().toString('base64')}`);
  }
  // At full size it lands pixel for pixel, so the slow smoothing is skipped.
  return `<image href="${drawn.get(key)}" width="${W}" height="${H}"${exact ? ' image-rendering="optimizeSpeed"' : ''}/>`;
}
