// tradeVoting.js — committee voting on trades, handled entirely by the bot.
//
// Replaces the reaction-based flow: the bot posts a readable trade card with
// Approve / Reject buttons, writes each vote straight into the
// TradeSubmission.votes array, and edits the message in place so the tally is
// always live. No polling of reaction counts, no ambiguity about who voted.

import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
} from "discord.js";
import { teamEmojiByName, devEmoji } from "./emoji.js";
import {
  getAllTrades,
  getTradeById,
  getPlayersByNames,
  lookupPlayerForTrade,
  getMemberByDiscordId,
  findMemberByIdentity,
  findMemberByTeam,
  memberDisplayName,
  updateEntity,
  invokeFunction,
  pollCached,
} from "./vault.js";
import { isRateLimited } from "./base44Pacer.js";
import { renderTradeCard } from "./tradeCard.js";

const VAULT_URL = process.env.VAULT_PUBLIC_URL || "https://xcfl-companion.com";

// Contract values arrive in raw dollars (1130000 -> $1.13M). Values under
// 1000 are assumed to already be in millions.
function fmtMoney(m) {
  if (m == null) return null;
  const n = Number(m);
  if (!Number.isFinite(n)) return null;
  const millions = n >= 1000 ? n / 1_000_000 : n;
  return `$${millions.toFixed(2)}M`;
}
const TRADE_CHANNEL_ID = process.env.TRADE_CHANNEL_ID || null;
// Approved trades are announced here. Rejections are resolved silently —
// the review card updates in place and nothing else is posted.
const TRADE_ANNOUNCE_CHANNEL_ID = process.env.TRADE_ANNOUNCE_CHANNEL_ID || null;

// How often to look for newly submitted trades to post. Committee review
// isn't split-second, so this can run a bit slower than a live-data watcher.
const WATCH_INTERVAL_MS = 90_000;

// customId: tvote:<action>:<tradeId>
const ID = (action, tradeId) => `tvote:${action}:${tradeId}`;

// ---- rendering -----------------------------------------------------------

// The attributes worth showing per position on a trade card — enough to judge
// the player without opening the app.
const CARD_ATTRS = {
  QB: [["THP", "throwPower"], ["SAC", "shortAcc"], ["MAC", "midAcc"], ["DAC", "deepAcc"], ["AWR", "awa"]],
  RB: [["SPD", "spd"], ["ACC", "acc"], ["AGI", "agi"], ["BTK", "breakTackle"], ["CAR", "carry"]],
  WR: [["SPD", "spd"], ["CTH", "catch"], ["RLS", "release"], ["CIT", "catchInTraffic"], ["SRR", "shortRouteRun"]],
  TE: [["SPD", "spd"], ["CTH", "catch"], ["CIT", "catchInTraffic"], ["RBK", "runBlock"], ["SRR", "shortRouteRun"]],
  OL: [["PBK", "passBlock"], ["RBK", "runBlock"], ["STR", "str"], ["AWR", "awa"], ["PRC", "playRecog"]],
  DL: [["BSH", "blockShed"], ["PMV", "powerMoves"], ["FMV", "finesseMoves"], ["TAK", "tackle"], ["PUR", "pursuit"]],
  LB: [["TAK", "tackle"], ["PUR", "pursuit"], ["HIT", "hitPower"], ["ZCV", "zoneCoverage"], ["PRC", "playRecog"]],
  CB: [["SPD", "spd"], ["MCV", "manCoverage"], ["ZCV", "zoneCoverage"], ["PRS", "press"], ["AGI", "agi"]],
  S: [["SPD", "spd"], ["ZCV", "zoneCoverage"], ["TAK", "tackle"], ["HIT", "hitPower"], ["PRC", "playRecog"]],
  K: [["KPW", "kickPower"], ["KAC", "kickAcc"], ["AWR", "awa"]],
};

function attrGroup(pos) {
  const p = String(pos ?? "").toUpperCase();
  if (p === "QB") return "QB";
  if (["HB", "RB", "FB"].includes(p)) return "RB";
  if (p === "WR") return "WR";
  if (p === "TE") return "TE";
  if (["LT", "LG", "C", "RG", "RT", "OL", "OT", "OG"].includes(p)) return "OL";
  if (["LE", "RE", "DT", "DE", "EDGE", "LEDGE", "REDGE", "DL"].includes(p)) return "DL";
  if (["MLB", "LOLB", "ROLB", "OLB", "ILB", "LB", "MIKE", "WILL", "SAM"].includes(p)) return "LB";
  if (p === "CB") return "CB";
  if (["FS", "SS", "S"].includes(p)) return "S";
  if (["K", "P"].includes(p)) return "K";
  return null;
}

// One player line: name, position, OVR, age, dev, then key attributes.
function playerLine(name, player) {
  if (!player) return `> **${name}**`;

  const url = `${VAULT_URL}/players/${encodeURIComponent(name)}`;
  const bits = [
    player.player_position ?? "?",
    player.player_ovr != null ? `${player.player_ovr} OVR` : null,
    player.player_age != null ? `${player.player_age}y` : null,
  ].filter(Boolean);

  const head = `> [**${name}**](<${url}>) — ${bits.join(" · ")} ${devEmoji(player.player_devTrait)}`;

  const lines = [head];

  // Contract — the committee needs the cap picture to judge a trade.
  const yl = player.player_contractYrsLeft;
  const cl = player.player_contractLength;
  const term =
    yl != null && cl != null ? `${yl}/${cl} yrs` : yl != null ? `${yl} yrs left` : null;
  const contract = [
    term,
    fmtMoney(player.player_capHit) ? `Cap ${fmtMoney(player.player_capHit)}` : null,
    fmtMoney(player.player_contractSalary)
      ? `Salary ${fmtMoney(player.player_contractSalary)}`
      : null,
    fmtMoney(player.player_capPenalty)
      ? `Dead ${fmtMoney(player.player_capPenalty)}`
      : null,
  ].filter(Boolean);
  if (contract.length) lines.push(`> -# ${contract.join(" · ")}`);

  // Key attributes for the position.
  const group = attrGroup(player.player_position);
  const attrs = group ? CARD_ATTRS[group] : null;
  if (attrs) {
    const shown = attrs
      .filter(([, k]) => player[k] != null)
      .map(([label, k]) => `${label} ${player[k]}`);
    if (shown.length) lines.push(`> -# ${shown.join(" · ")}`);
  }

  return lines.join("\n");
}

// How lopsided is this trade? Percentage gap between the two sides.
function fairness(v1, v2) {
  const a = Number(v1 ?? 0);
  const b = Number(v2 ?? 0);
  if (!a && !b) return { label: "No value data", diff: 0 };
  const diff = Math.abs(a - b);
  const bigger = Math.max(a, b) || 1;
  const pct = (diff / bigger) * 100;
  const favors = a > b ? "team1" : b > a ? "team2" : null;

  if (pct <= 8) return { label: "Even", diff, pct, favors };
  if (pct <= 20) return { label: "Slight edge", diff, pct, favors };
  if (pct <= 35) return { label: "Notable gap", diff, pct, favors };
  return { label: "Lopsided", diff, pct, favors };
}

// Build the full trade message. `players` is a Map of lowercased name -> Player.
export function tradeMessage(
  trade,
  players = new Map(),
  { decided = false, submitter = null, mention = false } = {}
) {
  const t1 = trade.team1 ?? "Team 1";
  const t2 = trade.team2 ?? "Team 2";
  const votes = Array.isArray(trade.votes) ? trade.votes : [];
  const approve = votes.filter((v) => v.vote === "approve");
  const reject = votes.filter((v) => v.vote === "reject");
  const needed = trade.votes_needed ?? 3;

  const out = [];

  // Ping the channel only on the initial post, never on later edits.
  if (mention) out.push("@everyone");

  // Heading reflects the outcome once decided.
  const status = trade.status ?? "pending";
  if (status === "approved") out.push(`# ✅ Trade Approved`);
  else if (status === "rejected" || status === "vetoed") out.push(`# ❌ Trade ${status === "vetoed" ? "Vetoed" : "Rejected"}`);
  else out.push(`# Trade Under Review`);

  out.push(`### ${teamEmojiByName(t1)} ${t1}  ↔  ${teamEmojiByName(t2)} ${t2}`);
  // trade.submitted_by holds a real name, which is private. Show it only
  // when it resolves to a league gamertag; otherwise omit the line.
  if (submitter) out.push(`-# Submitted by ${submitter}`);

  // Each side's assets.
  const sideBlock = (teamName, playerNames = [], picks = []) => {
    const lines = [``, `**${teamEmojiByName(teamName)} ${teamName} sends**`];
    if (!playerNames.length && !picks.length) {
      lines.push("> *nothing*");
      return lines;
    }
    for (const n of playerNames) {
      lines.push(playerLine(n, lookupPlayerForTrade(players, n, teamName)));
    }
    for (const p of picks) lines.push(`> Pick: **${p}**`);
    return lines;
  };

  out.push(...sideBlock(t1, trade.team1_players, trade.team1_picks));
  out.push(...sideBlock(t2, trade.team2_players, trade.team2_picks));

  // Value and fairness.
  const f = fairness(trade.team1_value, trade.team2_value);
  out.push("");
  out.push("**Value**");
  out.push(
    `> ${t1} **${Math.round(trade.team1_value ?? 0)}** · ${t2} **${Math.round(trade.team2_value ?? 0)}**`
  );
  const favorsName = f.favors === "team1" ? t1 : f.favors === "team2" ? t2 : null;
  out.push(
    `> ${f.label}${f.diff ? ` — ${Math.round(f.diff)} pt gap` : ""}` +
      (favorsName && f.pct > 8 ? `, favors **${favorsName}**` : "")
  );

  // Vote tally with names, so it's clear who has weighed in.
  out.push("");
  out.push(`**Committee Vote** — ${needed} needed to decide`);
  out.push(
    `> ✅ **${approve.length}**${approve.length ? ` — ${approve.map((v) => v.voter_name).join(", ")}` : ""}`
  );
  out.push(
    `> ❌ **${reject.length}**${reject.length ? ` — ${reject.map((v) => v.voter_name).join(", ")}` : ""}`
  );

  // Any comments left with votes.
  const comments = votes.filter((v) => v.comment);
  if (comments.length) {
    out.push("");
    out.push("**Notes**");
    for (const c of comments.slice(0, 5)) {
      out.push(`> **${c.voter_name}:** ${String(c.comment).slice(0, 200)}`);
    }
  }

  out.push("");
  out.push(`-# [Open in XCFL Vault](<${VAULT_URL}/trade-committee>)`);

  let content = out.join("\n");
  if (content.length > 2000) content = content.slice(0, 1997) + "…";

  return { content, embeds: [], components: voteRows(trade, decided) };
}

function voteRows(trade, decided) {
  const status = trade.status ?? "pending";
  const done = decided || status !== "pending";

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(ID("approve", trade.id))
      .setLabel("Approve")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Success)
      .setDisabled(done),
    new ButtonBuilder()
      .setCustomId(ID("reject", trade.id))
      .setLabel("Reject")
      .setEmoji("❌")
      .setStyle(ButtonStyle.Danger)
      .setDisabled(done),
    new ButtonBuilder()
      .setStyle(ButtonStyle.Link)
      .setLabel("Vote in App")
      .setURL(`${VAULT_URL}/trade-committee`)
  );
  return [row];
}

// ---- posting -------------------------------------------------------------

// Fetch the Player records for every player named in a trade.
async function playersForTrade(trade) {
  const names = [
    ...(trade.team1_players ?? []),
    ...(trade.team2_players ?? []),
  ];
  try {
    return await getPlayersByNames(names);
  } catch (err) {
    console.error("[TRADE VOTE] player lookup failed:", err.message);
    return new Map();
  }
}

// Resolve both teams' owners to Discord ids for tagging. Missing owners or
// unlinked Discord accounts are skipped rather than failing the post.
async function tradeOwners(trade) {
  const out = [];
  for (const teamName of [trade.team1, trade.team2]) {
    if (!teamName) continue;
    try {
      const member = await findMemberByTeam(teamName);
      if (!member) {
        console.log(`[TRADE VOTE] no owner found for ${teamName}`);
        continue;
      }
      if (!member.discord_user_id) {
        console.log(
          `[TRADE VOTE] ${memberDisplayName(member)} (${teamName}) has no linked Discord id`
        );
        continue;
      }
      out.push({
        team: teamName,
        name: memberDisplayName(member),
        discordId: String(member.discord_user_id),
      });
    } catch (err) {
      console.error(`[TRADE VOTE] owner lookup failed for ${teamName}:`, err.message);
    }
  }
  return out;
}

// Resolve the submitter to a safe display name, or null if we can't map it
// to a league member (in which case the name is left off the card).
async function submitterName(trade) {
  try {
    const member = await findMemberByIdentity(trade.submitted_by);
    return member ? memberDisplayName(member) : null;
  } catch (err) {
    console.error("[TRADE VOTE] submitter lookup failed:", err.message);
    return null;
  }
}

// Post a trade to the committee channel and record the message id so the
// tally can be edited in place later.
export async function postTrade(client, trade) {
  if (!TRADE_CHANNEL_ID) {
    console.error("[TRADE VOTE] TRADE_CHANNEL_ID not set — cannot post trades.");
    return null;
  }
  const channel = await client.channels.fetch(TRADE_CHANNEL_ID).catch(() => null);
  if (!channel) {
    console.error(`[TRADE VOTE] channel ${TRADE_CHANNEL_ID} not found.`);
    return null;
  }

  const players = await playersForTrade(trade);
  const submitter = await submitterName(trade);
  const payload = tradeMessage(trade, players, { submitter, mention: true });
  // allowedMentions must opt in explicitly or the ping is inert text.
  const msg = await channel.send({
    ...payload,
    allowedMentions: { parse: ["everyone"] },
  });

  try {
    await updateEntity("TradeSubmission", trade.id, {
      discord_message_id: msg.id,
      discord_channel_id: channel.id,
    });
  } catch (err) {
    console.error("[TRADE VOTE] could not save message id:", err.message);
  }
  console.log(`[TRADE VOTE] posted trade ${trade.id} as message ${msg.id}`);
  return msg;
}

// ---- voting --------------------------------------------------------------

export async function handleTradeVote(interaction) {
  const [, action, tradeId] = interaction.customId.split(":");
  await interaction.deferUpdate();

  try {
    // Only committee members may vote.
    const member = await getMemberByDiscordId(interaction.user.id);
    if (!member) {
      await interaction.followUp({
        content:
          "Your Discord account isn't linked to a league member, so I can't record your vote. An admin can link it in the Vault.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!member.is_committee) {
      await interaction.followUp({
        content: "Only trade committee members can vote on trades.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const trade = await getTradeById(tradeId);
    if (!trade) {
      await interaction.followUp({
        content: "That trade no longer exists.",
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if ((trade.status ?? "pending") !== "pending") {
      await interaction.followUp({
        content: `This trade is already **${trade.status}**.`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const voterName = memberDisplayName(member);
    const votes = Array.isArray(trade.votes) ? [...trade.votes] : [];
    const existing = votes.findIndex(
      (v) => String(v.voter_discord_id ?? "") === String(interaction.user.id)
    );

    const entry = {
      voter_email: member.username ?? "",
      voter_name: voterName,
      voter_discord_id: interaction.user.id,
      vote: action, // "approve" | "reject"
      comment: existing >= 0 ? votes[existing].comment ?? "" : "",
      voted_at: new Date().toISOString(),
    };

    let notice;
    if (existing >= 0) {
      const previous = votes[existing].vote;
      if (previous === action) {
        await interaction.followUp({
          content: `You already voted **${action}** on this trade.`,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      votes[existing] = entry;
      notice = `Vote changed from **${previous}** to **${action}**.`;
    } else {
      votes.push(entry);
      notice = `Vote recorded: **${action}**.`;
    }

    const votes_approve = votes.filter((v) => v.vote === "approve").length;
    const votes_reject = votes.filter((v) => v.vote === "reject").length;
    const needed = trade.votes_needed ?? 3;

    // Decide as soon as either side reaches the threshold.
    let status = trade.status ?? "pending";
    if (votes_approve >= needed) status = "approved";
    else if (votes_reject >= needed) status = "rejected";

    const patch = { votes, votes_approve, votes_reject, status };
    await updateEntity("TradeSubmission", tradeId, patch);

    const updated = { ...trade, ...patch };
    const players = await playersForTrade(updated);
    const submitter = await submitterName(updated);
    await interaction.editReply(
      tradeMessage(updated, players, { submitter, mention: false })
    );

    // Approvals get announced publicly; rejections resolve silently.
    if (status === "approved") {
      await announceApproval(interaction.client, updated);
    } else if (status === "rejected") {
      announced.add(tradeId); // decided — the watcher should not revisit it
    }

    if (status !== "pending" && status !== (trade.status ?? "pending")) {
      await interaction.followUp({
        content: `${notice} That decides it — the trade is **${status}**.`,
        flags: MessageFlags.Ephemeral,
      });
      console.log(`[TRADE VOTE] trade ${tradeId} decided: ${status}`);
    } else {
      await interaction.followUp({
        content: `${notice} (${votes_approve} approve · ${votes_reject} reject · ${needed} needed)`,
        flags: MessageFlags.Ephemeral,
      });
    }
  } catch (err) {
    console.error("[TRADE VOTE] failed:", err);
    try {
      await interaction.followUp({
        content: `Couldn't record that vote: ${err.message}`,
        flags: MessageFlags.Ephemeral,
      });
    } catch {}
  }
}

// ---- approval announcements ---------------------------------------------

// Trades we've already announced, so a restart or a second vote can't double
// post. Seeded at startup with everything already decided.
const announced = new Set();

// The public "this trade went through" post. Deliberately lighter than the
// review card: what moved, who won the vote, and a link.
export function approvalMessage(trade, players = new Map(), { owners = [] } = {}) {
  const t1 = trade.team1 ?? "Team 1";
  const t2 = trade.team2 ?? "Team 2";
  const votes = Array.isArray(trade.votes) ? trade.votes : [];
  const approve = votes.filter((v) => v.vote === "approve");
  const reject = votes.filter((v) => v.vote === "reject");

  const out = [];
  out.push(`# ✅ Trade Approved`);
  out.push(`### ${teamEmojiByName(t1)} ${t1}  ↔  ${teamEmojiByName(t2)} ${t2}`);

  const sideBlock = (teamName, playerNames = [], picks = []) => {
    const teamLink = `${VAULT_URL}/teams/${encodeURIComponent(teamName)}`;
    const lines = [``, `**${teamEmojiByName(teamName)} [${teamName}](<${teamLink}>) receives**`];
    if (!playerNames.length && !picks.length) {
      lines.push("> *nothing*");
      return lines;
    }
    for (const n of playerNames) {
      lines.push(playerLine(n, lookupPlayerForTrade(players, n, teamName)));
    }
    for (const p of picks) lines.push(`> Pick: **${p}**`);
    return lines;
  };

  // Each team receives what the OTHER side sent.
  out.push(...sideBlock(t1, trade.team2_players, trade.team2_picks));
  out.push(...sideBlock(t2, trade.team1_players, trade.team1_picks));

  // Tag the owners on both sides so they see it went through.
  const tags = owners.filter((o) => o?.discordId).map((o) => `<@${o.discordId}>`);
  if (tags.length) {
    out.push("");
    out.push(tags.join(" "));
  }

  out.push("");
  out.push(
    `-# Approved ${approve.length}\u2013${reject.length}` +
      (approve.length ? ` — ${approve.map((v) => v.voter_name).join(", ")}` : "")
  );
  out.push(`-# [View in XCFL Vault](<${VAULT_URL}/trade-committee>)`);

  let content = out.join("\n");
  if (content.length > 2000) content = content.slice(0, 1997) + "\u2026";
  return { content, embeds: [], components: [] };
}

// What each team receives: whatever the OTHER side sent.
export function tradeSides(trade, players = new Map()) {
  const side = (team, names, picks) => ({
    team,
    players: (names ?? []).map((name) => ({ name, player: lookupPlayerForTrade(players, name, team) })),
    picks: picks ?? [],
  });
  return [
    side(trade.team1 ?? "Team 1", trade.team2_players, trade.team2_picks),
    side(trade.team2 ?? "Team 2", trade.team1_players, trade.team1_picks),
  ];
}

// The approval as a graphic, with the owner tags and link as text. Falls back
// to the full text post if the picture can't be drawn.
export async function approvalPost(trade, players, { owners = [] } = {}, draw = renderTradeCard) {
  const sides = tradeSides(trade, players);
  let timer;
  try {
    const png = await Promise.race([
      draw(trade, sides),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timed out")), 20_000); }),
    ]);
    const tags = owners.filter((o) => o?.discordId).map((o) => `<@${o.discordId}>`);
    const alt = sides
      .map((s) => `${s.team} receives ${[...s.players.map((p) => p.name), ...s.picks].join(", ") || "nothing"}`)
      .join(". ");
    return {
      content: [tags.join(" "), `-# [View in XCFL Vault](<${VAULT_URL}/trade-committee>)`].filter(Boolean).join("\n"),
      embeds: [],
      components: [],
      files: [new AttachmentBuilder(png, { name: "trade-approved.png", description: alt.slice(0, 1000) })],
    };
  } catch (err) {
    console.error(`[TRADE VOTE] trade graphic failed, posting text: ${err.message}`);
    return approvalMessage(trade, players, { owners });
  } finally {
    clearTimeout(timer);
  }
}

// Post the approval announcement, once per trade.
export async function announceApproval(client, trade) {
  if (announced.has(trade.id)) return null;
  announced.add(trade.id); // claim it up front so a race can't double-post

  // This is the one place that reliably sees every newly-approved trade
  // regardless of how it got approved (in-app committee vote, admin force
  // approve, or these Discord buttons) — so it's also the right place to
  // make sure the roster actually moved. processApprovedTrade is idempotent
  // (Base44-side roster_processed flag), so calling it again here for a
  // trade the app already processed is a harmless no-op.
  try {
    const result = await invokeFunction("processApprovedTrade", { trade_id: trade.id });
    // invokeFunction now returns a structured {error} rejection instead of
    // throwing (see its own comment) -- this call site predates that and
    // only ever checked result.result.warnings, so a rejection would have
    // silently logged as "roster synced" with no warnings. Check error
    // explicitly rather than assume success just because nothing threw.
    if (result?.error) {
      console.error(`[TRADE VOTE] roster sync rejected for ${trade.id}: ${result.error}`);
    } else if (result?.result?.warnings?.length) {
      console.warn(`[TRADE VOTE] roster move for ${trade.id} had warnings:`, result.result.warnings);
    } else {
      console.log(`[TRADE VOTE] roster synced for approved trade ${trade.id}.`);
    }
  } catch (err) {
    console.error(`[TRADE VOTE] roster sync failed for trade ${trade.id}:`, err.message);
    // Don't block the announcement on this — Cody can replay it later via
    // Force Approve / processApprovedTrade, which is safe to call again.
  }

  if (!TRADE_ANNOUNCE_CHANNEL_ID) {
    console.log("[TRADE VOTE] TRADE_ANNOUNCE_CHANNEL_ID not set — skipping announcement.");
    return null;
  }
  const channel = await client.channels
    .fetch(TRADE_ANNOUNCE_CHANNEL_ID)
    .catch(() => null);
  if (!channel) {
    console.error(`[TRADE VOTE] announce channel ${TRADE_ANNOUNCE_CHANNEL_ID} not found.`);
    announced.delete(trade.id); // let a later tick retry
    return null;
  }

  try {
    const players = await playersForTrade(trade);
    const owners = await tradeOwners(trade);
    const payload = await approvalPost(trade, players, { owners });
    // Ping only the two owners — nothing broader.
    const msg = await channel.send({
      ...payload,
      allowedMentions: { users: owners.map((o) => o.discordId).filter(Boolean) },
    });
    console.log(
      `[TRADE VOTE] announced approved trade ${trade.id}` +
        ` (tagged ${owners.filter((o) => o.discordId).length} owner(s))`
    );
    return msg;
  } catch (err) {
    console.error("[TRADE VOTE] announcement failed:", err.message);
    announced.delete(trade.id);
    return null;
  }
}

// ---- watcher -------------------------------------------------------------

// Poll for pending trades that haven't been posted yet and post them.
export function startTradeWatcher(client) {
  if (!TRADE_CHANNEL_ID) {
    console.log("ℹ️  TRADE_CHANNEL_ID not set — trade voting posts disabled.");
    return;
  }

  // On startup, treat everything already decided as announced so a restart
  // never replays old approvals into the channel. `announced` is purely
  // in-memory (no persisted record), so this seed is the ONLY thing
  // standing between a restart and re-blasting every approved trade in the
  // league — confirmed live: a transient failure here let ticking start
  // anyway with an empty set, and the very next tick announced all of them
  // at once. Retries with backoff instead of silently giving up after one
  // attempt.
  const seed = async () => {
    const all = await getAllTrades(); // let it throw — seedWithRetry() below decides what to do
    let n = 0;
    for (const t of all) {
      if ((t.status ?? "pending") !== "pending") {
        announced.add(t.id);
        n++;
      }
    }
    console.log(`[TRADE VOTE] seeded ${n} already-decided trade(s).`);
  };

  const seedWithRetry = async () => {
    for (let attempt = 1; attempt <= 5; attempt++) {
      try {
        await seed();
        return;
      } catch (err) {
        console.error(`[TRADE VOTE] seed attempt ${attempt}/5 failed:`, err.message);
        await new Promise((r) => setTimeout(r, 5000 * attempt));
      }
    }
    // Still couldn't seed after 5 tries. Ticking has to start eventually —
    // a permanently silent trade watcher is worse than a bounded, one-time
    // reflood risk — but this is loud on purpose, since it's the one
    // condition that can still cause exactly the bug this retry loop
    // exists to prevent.
    console.error(
      "[TRADE VOTE] seed failed after 5 attempts — starting the watcher anyway. " +
        "Approved trades may re-announce until this resolves; check Base44/network health."
    );
  };

  const tick = async () => {
    // An app-wide Base44 pause is in effect (see base44Pacer.js) -- sit this
    // tick out rather than piling onto it. The next tick checks again.
    if (isRateLimited()) return;

    try {
      // Cached -- getPendingTrades/getAllTrades are only ever used by this
      // watcher's own seed/tick, so re-reading the whole TradeSubmission
      // collection every tick with no caching was pure waste, and part of
      // what tripped Base44's read-rate limit. One read now serves both the
      // pending list (derived in memory, same filter getPendingTrades()
      // uses) and the full list, instead of two separate live reads per
      // tick. TTL is just under the tick interval so the watcher's own
      // scheduled tick always finds it expired, while anything landing in
      // the same window is served from cache. handleTradeVote's own
      // getTradeById() (a live, per-vote lookup) is untouched and stays
      // fully fresh.
      let all = await pollCached('trades:all', 85_000, () => getAllTrades(300, { reuse: true }));

      // postTrade() doesn't check again, so confirm with a live read that a
      // trade still needs posting: another container may have just posted it.
      const needsPost = (t) => (t.status ?? 'pending') === 'pending' && !t.discord_message_id;
      if (all.some(needsPost)) all = await getAllTrades(300);

      // 1) Post newly submitted trades for review.
      const pending = all.filter((t) => (t.status ?? 'pending') === 'pending');
      const unposted = pending.filter((t) => !t.discord_message_id);
      if (unposted.length) {
        console.log(`[TRADE VOTE] ${unposted.length} trade(s) to post.`);
        // Oldest first so the channel reads in submission order.
        for (const trade of unposted.reverse()) {
          await postTrade(client, trade);
        }
      }

      // 2) Announce approvals — including ones decided in the app rather than
      //    through the Discord buttons. Rejections stay silent.
      for (const t of all) {
        if (t.status === "approved" && !announced.has(t.id)) {
          await announceApproval(client, t);
        } else if (t.status === "rejected" || t.status === "vetoed") {
          announced.add(t.id);
        }
      }
    } catch (err) {
      console.error("[TRADE VOTE] watcher error:", err.message);
    }
  };

  // Seed first, then sweep shortly after startup and on an interval.
  seedWithRetry().then(() => {
    setTimeout(tick, 10_000);
    setInterval(tick, WATCH_INTERVAL_MS);
  });
  console.log(
    `Trade voting watcher started (review: ${TRADE_CHANNEL_ID}` +
      `, announce: ${TRADE_ANNOUNCE_CHANNEL_ID ?? "not set"}).`
  );
}
