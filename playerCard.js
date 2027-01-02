// playerCard.js — the /player card: front and back next to each other (collectorCard.js).
// A rostered player's ratings are public, so exact values show.

import { loadPortrait, splitName } from './wideCard.js';

export { renderCollectorCard as renderPlayerCard } from './collectorCard.js';
export { loadPortrait, splitName };

// Framing for EA portraits inside a round medallion (the weekly digest).
export const PORTRAIT_FRAMING = { scale: 1.05, originY: 0.5, dy: 0.06 };
