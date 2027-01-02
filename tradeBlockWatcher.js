// tradeBlockWatcher.js — posts a poster when an owner puts a star on the block.
//
//   TRADE_BLOCK_CHANNEL_ID   channel to post in. Nothing is posted until it is set.
//   TRADE_BLOCK_MIN_OVR      overall that counts as a star (default 90). X-Factors always do.
//
// Nothing is stored. A listing is due while it is new, and the channel's own
// recent messages show which players were already posted, so a restart never
// repeats one and the first run never posts the existing block.

import { AttachmentBuilder } from "discord.js";
import { getTradeBlock, getLeagueMembers, memberDisplayName } from "./vault.js";
import { isRateLimited } from "./base44Pacer.js";
import { playerUrl, routeUrl, ROUTES } from "./embeds.js";
import { renderTradeBlockPoster, blockPlayers, posterButtons } from "./tradeBlockCard.js";
import { devTrait } from "./wideCard.js";

const CHANNEL_ID = process.env.TRADE_BLOCK_CHANNEL_ID;
const MIN_OVR = Number(process.env.TRADE_BLOCK_MIN_OVR) || 90;
const POLL_MS = 5 * 60_000;
const NEW_MS = 6 * 60 * 60_000; // older listings are not news
const SETTLE_MS = 4 * 60_000; // let an owner finish adding players, for one post instead of several
const REPEAT_MS = 7 * 24 * 60 * 60_000; // taking a player off and back on is not news

const mention = (e) => `[**${e.player_fullName}**](<${playerUrl(e.player_fullName)}>)`;
const headed = (team) => `— ${team}`;

/** New star listings by team, as [{ team, stars, entries }]. `posted` is the text of recent posts. */
export function dueListings(entries, posted, now = Date.now()) {
  const teams = new Map();
  for (const e of entries) if (e.team_name) teams.set(e.team_name, [...(teams.get(e.team_name) ?? []), e]);
  const out = [];
  for (const [team, mine] of teams) {
    const age = (e) => now - Date.parse(e.created_date);
    const stars = blockPlayers(mine).filter((e) =>
      (Number(e.player_ovr) >= MIN_OVR || devTrait(e.player_devTrait)?.label === "X-Factor") &&
      age(e) < NEW_MS &&
      !posted.some((text) => text.includes(mention(e)) && text.includes(headed(team))));
    if (stars.length && mine.every((e) => !(age(e) < SETTLE_MS))) out.push({ team, stars, entries: mine });
  }
  return out;
}

export const blockMessage = ({ team, stars }) =>
  `${stars.map(mention).join(", ")} ${stars.length > 1 ? "are" : "is"} on the block ${headed(team)}\n-# [See the full trade block](<${routeUrl(ROUTES.tradeBlock)}>)`;

async function tick(client) {
  if (isRateLimited()) return;
  const { entries } = await getTradeBlock();
  if (!dueListings(entries, []).length) return; // no Discord read on a quiet tick
  const channel = await client.channels.fetch(CHANNEL_ID);
  const recent = await channel.messages.fetch({ limit: 100 });
  const posted = [...recent.values()]
    .filter((m) => m.author.id === client.user.id && Date.now() - m.createdTimestamp < REPEAT_MS)
    .map((m) => m.content);
  for (const due of dueListings(entries, posted)) {
    const message = { content: blockMessage(due), components: posterButtons(due.entries, due.stars[0]), allowedMentions: { parse: [] } };
    try {
      const owner = (await getLeagueMembers()).find((m) => m.team_name === due.team);
      const png = await renderTradeBlockPoster({ ...due, owner: owner ? memberDisplayName(owner) : null, star: due.stars[0] });
      message.files = [new AttachmentBuilder(png, { name: "trade-block.jpg", description: `${due.team} trade block: ${due.stars.map((e) => `${e.player_fullName}, ${e.player_position} ${e.player_ovr}`).join("; ")}`.slice(0, 1000) })];
    } catch (err) {
      console.error(`[BLOCK] poster failed, posting text: ${err.message}`);
    }
    await channel.send(message);
    console.log(`[BLOCK] posted ${due.stars.length} star(s) for ${due.team}`);
  }
}

export function startTradeBlockWatcher(client) {
  if (!CHANNEL_ID) {
    console.log("[BLOCK] TRADE_BLOCK_CHANNEL_ID not set — trade block posters disabled.");
    return;
  }
  console.log(`[BLOCK] watcher starting — channel ${CHANNEL_ID}, every ${POLL_MS / 60_000} min, ${MIN_OVR}+ overall`);
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try { await tick(client); } catch (err) { console.error("[BLOCK] poll failed:", err.message); } finally { busy = false; }
  };
  setTimeout(run, 60_000);
  setInterval(run, POLL_MS);
}
