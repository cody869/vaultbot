/*
 * Sends the Vault beta its own copy of every parsed #schedule post.
 *
 * Uses the key in BETA_EXPORT_URL, so there is nothing else to set. Like the
 * export copies, these go out in the background and never hold up the bot. The
 * beta keeps one row per Discord message, so sending a post twice is harmless.
 */
import { createBetaExport } from "./betaExport.js";

const FROM = "/ea-import/";
const TO = "/schedule-posts/";

export function createBetaSchedule(address, options = {}) {
  const log = options.log || console;
  const usable = !!address?.includes(FROM);
  if (address?.trim() && !usable) log.warn("[SCHEDULE] BETA_EXPORT_URL is not an EA import address, so the beta gets no schedule posts.");
  const beta = createBetaExport(usable ? address.replace(FROM, TO) : "", { tag: "[SCHEDULE]", ...options });

  const send = (posts) => {
    if (usable && posts.length) beta.send(posts.length === 1 ? "a schedule post" : `${posts.length} schedule posts`, JSON.stringify({ posts }));
  };
  return {
    send,
    async catchUp(read) {
      if (!usable) return;
      try {
        send(await read());
      } catch (e) {
        log.warn(`[SCHEDULE] could not read recent posts for the beta: ${e.message}`);
      }
    },
    idle: beta.idle,
  };
}
