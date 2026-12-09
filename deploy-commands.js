// deploy-commands.js — registers slash commands with Discord.
// Run this once (and again whenever you change commands): npm run deploy
import "dotenv/config";
import { REST, Routes, SlashCommandBuilder } from "discord.js";
import { fantasyCommand } from "./fantasyDeployCommands.js";
import { adminCommandBuilder } from "./adminCommands.js";
import { vegasCommand } from "./vegasCommands.js";
import { TEAM_STAT_CATEGORIES } from "./teamStatCategories.js";
import { survivorCommand } from "./survivorCommands.js";

export const commands = [
  new SlashCommandBuilder()
    .setName("standings")
    .setDescription("Show the current XCFL standings")
    .addIntegerOption((o) =>
      o.setName("season").setDescription("Season number (defaults to latest)")
    ),

  new SlashCommandBuilder()
    .setName("playoffs")
    .setDescription("Current playoff picture, by conference")
    .addIntegerOption((o) =>
      o.setName("season").setDescription("Season number (defaults to latest)")
    ),

  new SlashCommandBuilder()
    .setName("leaders")
    .setDescription("Show stat leaders")
    .addStringOption((o) =>
      o
        .setName("category")
        .setDescription("Which stat category")
        .setRequired(true)
        .addChoices(
          { name: "Passing YDs", value: "passing_yds" },
          { name: "Passing TDs", value: "passing_tds" },
          { name: "Passing INTs", value: "passing_ints" },
          { name: "Rushing YDs", value: "rushing_yds" },
          { name: "Rushing TDs", value: "rushing_tds" },
          { name: "Fumbles", value: "fumbles" },
          { name: "Receptions", value: "receptions" },
          { name: "Receiving YDs", value: "receiving_yds" },
          { name: "Receiving TDs", value: "receiving_tds" },
          { name: "Sacks", value: "sacks" },
          { name: "Defensive INTs", value: "def_ints" },
          { name: "Forced Fumbles", value: "forced_fumbles" }
        )
    )
    .addIntegerOption((o) =>
      o.setName("count").setDescription("How many to show (default 10)")
    ),

  new SlashCommandBuilder()
    .setName("player")
    .setDescription("Look up a player's card (ratings, contract, abilities)")
    .addStringOption((o) =>
      o
        .setName("name")
        .setDescription("Start typing a player name, then pick from the list")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  new SlashCommandBuilder()
    .setName("prospect")
    .setDescription("Look up a draft prospect's scouting card (gated to what's currently scoutable)")
    .addIntegerOption((o) =>
      o
        .setName("season")
        .setDescription("Draft class — start typing, then pick from the list")
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addStringOption((o) =>
      o
        .setName("name")
        .setDescription("Start typing a prospect name, then pick from the list")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  new SlashCommandBuilder()
    .setName("compare")
    .setDescription("Compare two players side by side")
    .addStringOption((o) =>
      o
        .setName("player1")
        .setDescription("First player — pick from the list")
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addStringOption((o) =>
      o
        .setName("player2")
        .setDescription("Second player — pick from the list")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  new SlashCommandBuilder()
    .setName("team")
    .setDescription("Show a team's record, roster, cap outlook, and trade block")
    .addStringOption((o) =>
      o
        .setName("team")
        .setDescription("Team name or abbreviation (defaults to your own linked team)")
        .setRequired(false)
        .setAutocomplete(true)
    ),

  new SlashCommandBuilder()
    .setName("teamstats")
    .setDescription("Team stat leaders — teams ranked on a season stat")
    .addStringOption((o) =>
      o
        .setName("category")
        .setDescription("Which team stat")
        .setRequired(true)
        .addChoices(
          ...Object.entries(TEAM_STAT_CATEGORIES).map(([value, c]) => ({ name: c.label, value }))
        )
    )
    .addIntegerOption((o) =>
      o.setName("count").setDescription("How many teams to show (default 10, max 32)")
    )
    .addIntegerOption((o) =>
      o.setName("season").setDescription("Season number (defaults to latest)")
    ),

  new SlashCommandBuilder()
    .setName("rivalry")
    .setDescription("All-time head-to-head record between two league members")
    .addStringOption((o) =>
      o
        .setName("member1")
        .setDescription("First league member")
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addStringOption((o) =>
      o
        .setName("member2")
        .setDescription("Second member (defaults to you)")
        .setAutocomplete(true)
    ),

  new SlashCommandBuilder()
    .setName("scores")
    .setDescription("Show game scores for a week")
    .addIntegerOption((o) =>
      o
        .setName("week")
        .setDescription("Week number (defaults to the latest week)")
        .setAutocomplete(true)
    )
    .addIntegerOption((o) =>
      o.setName("season").setDescription("Season number (defaults to latest)")
    ),

  new SlashCommandBuilder()
    .setName("submit_trade")
    .setDescription("Build and submit a trade step by step")
    .addStringOption((o) =>
      o
        .setName("team1")
        .setDescription("First team in the trade")
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addStringOption((o) =>
      o
        .setName("team2")
        .setDescription("Second team in the trade")
        .setRequired(true)
        .setAutocomplete(true)
    ),

  new SlashCommandBuilder()
    .setName("power")
    .setDescription("Show the latest power rankings"),

  new SlashCommandBuilder()
    .setName("tradeblock")
    .setDescription("Show players and picks on the trade block (defaults to your own team)")
    .addStringOption((o) =>
      o
        .setName("team")
        .setDescription("A team's name or abbreviation, or \"all\" for the whole league (default: your team)")
    ),

  new SlashCommandBuilder()
    .setName("trades")
    .setDescription("Show recent trade submissions")
    .addStringOption((o) =>
      o
        .setName("status")
        .setDescription("Filter by status")
        .addChoices(
          { name: "Approved", value: "approved" },
          { name: "Pending", value: "pending" },
          { name: "Rejected", value: "rejected" }
        )
    ),

  new SlashCommandBuilder()
    .setName("news")
    .setDescription("Latest articles from the Vault newsroom")
    .addStringOption((o) =>
      o
        .setName("category")
        .setDescription("Filter by category")
        .addChoices(
          { name: "League News", value: "League News" },
          { name: "Team Report", value: "Team Report" },
          { name: "Analysis", value: "Analysis" },
          { name: "Recap", value: "Recap" },
          { name: "Draft", value: "Draft" },
          { name: "Trade Talk", value: "Trade Talk" },
          { name: "Interview", value: "Interview" },
          { name: "Op-Ed", value: "Op-Ed" },
          { name: "Rumor Mill", value: "Rumor Mill" },
          { name: "Announcement", value: "Announcement" },
          { name: "History", value: "History" }
        )
    )
    .addIntegerOption((o) =>
      o
        .setName("count")
        .setDescription("How many to show (1-10)")
        .setMinValue(1)
        .setMaxValue(10)
    ),

  adminCommandBuilder,

  // /fantasy and its subcommands (best ball league).
  ...fantasyCommand,

  // /bet place|mine (in-house Vegas sportsbook).
  ...vegasCommand,

  // /survivor pick|mine (weekly Survivor Pool).
  ...survivorCommand,
].map((c) => c.toJSON());

// Registers the current command set with Discord. Safe to call on every
// startup — Discord does a full replace, so it always reflects this code
// (including option changes like autocomplete). Returns true on success.
export async function registerCommands() {
  const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;
  if (!DISCORD_TOKEN || !DISCORD_CLIENT_ID) {
    console.error("Cannot register commands: missing DISCORD_TOKEN or DISCORD_CLIENT_ID");
    return false;
  }
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);
  const route = DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DISCORD_GUILD_ID)
    : Routes.applicationCommands(DISCORD_CLIENT_ID);
  try {
    await rest.put(route, { body: commands });
    console.log(
      DISCORD_GUILD_ID
        ? "✅ Guild commands registered (instant)."
        : "✅ Global commands registered (can take up to 1 hour)."
    );
    return true;
  } catch (err) {
    console.error("Command registration failed:", err.message);
    return false;
  }
}

// Only run registration directly when invoked as `node deploy-commands.js`.
if (process.argv[1] && process.argv[1].endsWith("deploy-commands.js")) {
  registerCommands();
}
