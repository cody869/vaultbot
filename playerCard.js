// playerCard.js — the two sides of the /player card. The Flip button turns it over:
//
//   overview  the front (collectorCard.js)
//   back      contract, ratings, abilities
//
// A rostered player's ratings are public, so exact values show.

import { loadPortrait, splitName } from './wideCard.js';
import { renderCollectorCard } from './collectorCard.js';

export { loadPortrait, splitName };

// Framing for EA portraits inside a round medallion (the weekly digest).
export const PORTRAIT_FRAMING = { scale: 1.05, originY: 0.5, dy: 0.06 };

/**
 * @param {object} p      Player row
 * @param {object} team   roster/team row from getRosterFor (may be null)
 * @param {string} view   "overview" | "back"
 * @param {object} data   { art } for the front
 * @returns {Promise<Buffer>} JPEG
 */
export const renderPlayerCard = (p, team = null, view = 'overview', data = {}) => renderCollectorCard(p, team, view, data.art);
