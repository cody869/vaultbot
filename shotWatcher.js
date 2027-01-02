// shotWatcher.js: looks through finished game streams for close-ups of players
// who still need card art, and hands them to the Vault for a commissioner to check.
//
// The Vault decides everything: whether this is on, how many games a day, which
// game is next and who is wanted. While it is off, a tick is one small request.
//
// Environment:
//   ANTHROPIC_API_KEY       required; without it this stays off
//   PLAYER_SHOTS_DISABLED   set to "true" to turn it off entirely
import { playerShots } from "./vault.js";
import { closeUps, findVideo } from "./vodFrames.js";
import { findShots } from "./shotReader.js";

const EVERY = 10 * 60_000;
let running = false;

/** One game at most. Resolves to what happened, for the log and the tests. */
export async function scanNext({ vault = playerShots, video = findVideo, frames = closeUps, find = findShots } = {}) {
  const job = await vault("next", {});
  if (!job?.scan) return "nothing to do";
  const finish = (p) => vault("done", { scan: job.scan, ...p });
  let usage = null;
  try {
    const recording = await video(job.login, job.started_at);
    if (!recording) {
      await finish({ ok: false, note: "No recording of this game on Twitch" });
      return "no recording";
    }
    const seen = await frames(recording.id);
    const found = await find(job, seen.frames, { near: seen.near });
    usage = found.usage;
    let saved = 0;
    for (const s of found.shots) {
      try {
        await vault("save", { scan: job.scan, roster_id: s.roster_id, at: Math.round(s.at), jpeg: s.jpeg.toString("base64") });
        saved += 1;
      } catch (err) { console.error(`[SHOTS] one shot was not saved: ${err.message}`); }
    }
    await finish({ ok: true, looked: seen.looked, usage });
    console.log(`[SHOTS] ${job.away} at ${job.home}: ${seen.looked} frames, ${seen.frames.length} close-ups, ${usage.reads} reads, ${saved} saved`);
    return "scanned";
  } catch (err) {
    console.error(`[SHOTS] ${job.away} at ${job.home} failed: ${err.message}`);
    await finish({ ok: false, note: "The stream could not be read", usage }).catch(() => {});
    return "failed";
  }
}

export function startShotWatcher() {
  if (process.env.PLAYER_SHOTS_DISABLED === "true") return;
  if (!process.env.ANTHROPIC_API_KEY) { console.log("[SHOTS] off: set ANTHROPIC_API_KEY to find player shots on streams"); return; }
  const tick = async () => {
    if (running) return;
    running = true;
    try { await scanNext(); } catch (err) { console.error("[SHOTS]", err.message); } finally { running = false; }
  };
  setInterval(tick, EVERY);
  setTimeout(tick, 60_000);
}
