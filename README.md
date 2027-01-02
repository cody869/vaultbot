# XCFL Vault — Discord Bot

A Discord bot that pulls live league data from your **XCFL Vault** Base44 app and posts it into your server as clean embeds.

## Commands

| Command | What it does |
|---|---|
| `/standings [season]` | Current standings (defaults to the latest season) |
| `/leaders <category> [count]` | Stat leaders — passing/rushing/receiving yds·tds, ints, fumbles, receptions, sacks, def ints, forced fumbles |
| `/scores [week] [season]` | Game scores for a week (defaults to latest); week has autocomplete |
| `/submit_trade` | Build a trade step by step (teams → players → picks), then hand off to the app to finalize |
| `/power` | Latest power rankings as a graphic, with movement arrows (text list if the image fails) |
| `/tradeblock [team]` | Trade block — all teams, or filter to one (name or abbreviation) |
| `/trades [status]` | Recent trade submissions (filter by approved/pending/rejected) |

---

## One-time setup

### 1. Install Node.js
Install Node.js 18 or newer from https://nodejs.org. Verify with `node -v`.

### 2. Get the code ready
Unzip this folder, open a terminal inside it, and run:
```
npm install
```

### 3. Create your Discord bot
1. Go to https://discord.com/developers/applications → **New Application**.
2. Open the **Bot** tab → **Reset Token** → copy the token.
3. Open **General Information** → copy the **Application ID**.
4. Under **Installation** (or **OAuth2 → URL Generator**), select scopes
   `bot` and `applications.commands`, then open the generated URL to invite
   the bot to your server.

### 4. Get your Discord server ID
Enable **Developer Mode** (Discord Settings → Advanced), then right-click your
server icon → **Copy Server ID**.

### 5. Configure environment variables
Copy `.env.example` to `.env` and fill in the values:
```
cp .env.example .env
```
Your `BASE44_APP_ID` is already filled in. You only need to add the three
Discord values.

> **Embed links:** Embed titles link to `https://xcfl-companion.com` by default.
> To change it (e.g. a different domain), set `VAULT_PUBLIC_URL` in your
> environment.

> **Base44 access:** The bot reads your league entities (standings, stats,
> rankings, trades), which all have public read permissions, so just the
> app ID is enough. If you ever restrict those entities, generate a Base44
> API token and set `BASE44_AUTH_TOKEN` in `.env`.

### 6. Start the bot
```
npm start
```
You should see `✅ XCFL Vault bot online`. Commands now register
**automatically on every startup**, so you don't need a separate deploy step —
just run `npm start` (or let Railway run it). The `npm run deploy` command still
exists if you ever want to register manually.

---

## Hosting it 24/7 (recommended)

The bot only responds while it's running. For always-on hosting, **Railway**
is the easiest:

1. Push this folder to a GitHub repo (or use Railway's "Deploy from local").
2. Create a project at https://railway.app → **Deploy from GitHub repo**.
3. In the project **Variables** tab, add the same keys from your `.env`.
4. Railway auto-detects Node and runs `npm start`. Run the deploy step once
   (locally, or as a one-off Railway command) to register the commands.

**Alternatives:** Fly.io and Render have similar free/cheap tiers. Replit works
for testing but tends to sleep unless you pay for "Always On."

---

## Custom emoji (team logos & dev traits)

The bot automatically uses your server's custom emoji. On startup it reads every
custom emoji in your server and matches them by name:

- **Team logos** by abbreviation: `:ari:`, `:cle:`, `:den:`, etc.
- **Dev traits**: `:xfactor_dev:`, `:superstar_dev:`, `:star_dev:`, `:normal_dev:`

No IDs to copy — just make sure those emoji exist in the server the bot is in.
If you add, rename, or replace emoji, restart the bot to refresh the cache. Any
emoji it can't find falls back to a plain unicode symbol, so nothing breaks.

> Team abbreviations come from your Roster/Player data (`team_abbrName`). If an
> emoji name doesn't match the abbreviation (e.g. data says `JAX` but the emoji
> is `:jac:`), tell me and I'll add an alias.

## Auto-posting (optional)

The bot can automatically post standings, scores, and/or power rankings to a
channel on a weekly schedule. It's off unless you set a channel. Configure with
environment variables (in Railway's Variables tab):

| Variable | Meaning | Default |
|---|---|---|
| `TRADE_BLOCK_CHANNEL_ID` | Channel for a poster when an owner puts a star (90+ or X-Factor) on the trade block. | (off) |
| `TRADE_BLOCK_MIN_OVR` | Overall that counts as a star for those posters. | `90` |
| `AUTOPOST_CHANNEL_ID` | Channel to post into. **Setting this enables auto-posting.** | (off) |
| `AUTOPOST_DAY` | Day(s) of week, 0=Sun … 6=Sat. One (`1`), a list (`0,1,2,3,4,5,6`), or `*` for every day | `1` (Mon) |
| `AUTOPOST_HOUR` | Hour 0–23 | `12` |
| `AUTOPOST_CONTENT` | Comma list of `standings`, `scores`, `power` | `standings,scores` |
| `AUTOPOST_ONLY_ON_CHANGE` | If `true`, only post when there are new game results since the last post | `true` |
| `TZ` | Timezone, e.g. `America/Los_Angeles` | server default |

To get a channel ID: enable Developer Mode in Discord, right-click the channel
→ Copy Channel ID. Make sure the bot can see and post in that channel.

Example: post standings + scores every Monday at 10am Pacific →
`AUTOPOST_CHANNEL_ID=...`, `AUTOPOST_DAY=1`, `AUTOPOST_HOUR=10`,
`AUTOPOST_CONTENT=standings,scores`, `TZ=America/Los_Angeles`.

## Madden exports to the Vault beta (optional)

Set `BETA_EXPORT_URL` to send the Vault beta a copy of every Madden export. Get the
address from **Commissioner → EA imports → Create address** on the beta. It works like
a password, so keep it in Railway's Variables tab only; the bot never logs it.

Copies are sent in the background, so a slow or broken beta can't hold up or fail the
real export. Clear the variable to stop them.

The same address also gets a copy of each parsed #schedule post, plus the 100 newest posts
a minute after the bot starts, in case any were missed.

## Live scores on the game broadcast (optional)

While the league broadcast is on air, the bot reads the Madden scorebug off
each live game's Twitch stream about once a minute and writes the score to the
Vault (`LiveScore`), where the game broadcast overlay shows it in the ticker,
rail and scoreboards.

It **only runs while the broadcast is live**: the host flips **Live scores** on
in the Vault host panel (`/broadcast/game/host`), and that page keeps a
heartbeat going while it is open. Switch it off or close the panel and the bot
stops reading streams within a few minutes. Otherwise it does nothing (one
cached Vault read per minute, no Twitch or Anthropic calls).

| Variable | Meaning | Default |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude API key used to read the scorebug. **Without it the feature stays off.** | (off) |
| `LIVE_SCORE_MODEL` | Claude model for the reads, e.g. `claude-haiku-5-5` for a much cheaper read | `claude-opus-5-5` |
| `LIVE_SCORE_POLL_SECONDS` | Seconds between reads | `60` |
| `LIVE_SCORE_DISABLED` | `true` turns the feature off entirely | (on when the key is set) |
| `FFMPEG_PATH` | Use this ffmpeg instead of the bundled one | bundled |

Frames come from Twitch's public web-player endpoints (not an official API).
The bot keeps one viewing session per stream and never reads ad segments: during
an ad break the last score just stays up. A reading that doesn't add up (a
score going down, a jump of more than 8, the quarter going backwards) is held
until the next read confirms it.

Check the reader on a screenshot: `node scorebugReader.js frame.png`

## Reading only what changed

The watchers look for news every minute, but most tables change a few times a day. About
once a minute the bot asks the Vault which tables changed (`changeTracker.js`) and reuses
its last copy of the rest. If that check fails or isn't available, it reads everything
live as before. Its own writes always make the next read live.

A polling read opts in with `list(entity, filter, { reuse: true })`. Don't use it for a read
that decides whether something was already posted or claimed: a reused copy can be about a
minute behind.

| Variable | Meaning | Default |
|---|---|---|
| `VAULT_REUSE_READS` | `off` makes every read live | (on) |

Run the tests with `node --test`.

## Customizing

- **Add a command:** add a builder in `deploy-commands.js`, a data function in
  `vault.js`, an embed in `embeds.js`, and a `case` in `index.js`. Re-run
  `npm run deploy`.
- **Change the cycle:** edit `XCFL_CYCLE` in `.env` (currently `M26`).
- **Colors / styling:** tweak `VAULT_COLOR` and the embed builders in `embeds.js`.
