/*
 * Persistence for the EA connection.
 *
 * WHY A FILE AND NOT BASE44:
 * This blob is a live credential for your EA account. Anything in a Vault
 * entity is readable by whatever can read that entity, and the bot logs in
 * as a normal (non-admin) BOT_EMAIL user, so an admin-only RLS rule would
 * lock the bot out of its own token. A Railway volume keeps the secret off
 * the app database entirely and gives us single-writer semantics for free.
 *
 * Set EA_STORE_PATH to a path on a mounted Railway volume (e.g. /data/ea.json).
 */

import fs from "node:fs/promises";
import path from "node:path";

import { refreshToken, refreshBlazeSession, retrieveBlazeSession, createEAClient } from "./eaClient.js";

const STORE_PATH = process.env.EA_STORE_PATH || "/data/ea.json";
const LOCK_PATH = `${STORE_PATH}.lock`;
const LOCK_STALE_MS = 2 * 60 * 1000;
const CONNECT_TIMEOUT_MS = Number(process.env.EA_CONNECT_TIMEOUT_MS || 30_000);

// Rejects instead of hanging forever if refreshToken/refreshBlazeSession/
// retrieveBlazeSession/createEAClient stalls on a slow or dead EA endpoint.
// Unlike the export POSTs in eaExport.js (which already use
// AbortSignal.timeout), nothing here had any timeout at all -- confirmed
// live as "Connecting to EA…" sitting stuck indefinitely with no error.
// Because every getConnectedClient() call is chained through the
// `serialize()` queue below, an unbounded hang here doesn't just freeze one
// export -- it wedges every future EA operation (other exports, the
// keep-alive watcher, /admin's game pickers) behind it until a restart.
function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000}s`)), ms)),
  ]);
}

/*
 * In-process serialization. Every refresh rotates BOTH EA tokens, so two
 * overlapping refreshes race and one of them invalidates the other's chain
 * — which costs a browser relink, not just a retry. This chain plus the
 * lockfile below is the whole safety story.
 */
let queue = Promise.resolve();
function serialize(fn) {
  const run = queue.then(fn, fn);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function readStore() {
  try {
    return JSON.parse(await fs.readFile(STORE_PATH, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

/** Write via temp file + rename so a crash mid-write can't truncate the token. */
async function writeStore(data) {
  await fs.mkdir(path.dirname(STORE_PATH), { recursive: true });
  const tmp = `${STORE_PATH}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(tmp, STORE_PATH);
}

/*
 * Cross-process guard, for the window where a Railway deploy overlaps two
 * containers on the same volume. Same lesson as the news watcher: the
 * durable artifact is the lock, not an in-memory flag.
 */
async function acquireLock() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      await fs.mkdir(path.dirname(LOCK_PATH), { recursive: true });
      const handle = await fs.open(LOCK_PATH, "wx");
      await handle.writeFile(`${process.pid}:${Date.now()}`);
      await handle.close();
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      // Break a lock left behind by a container that died mid-refresh.
      try {
        const stat = await fs.stat(LOCK_PATH);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.unlink(LOCK_PATH);
          continue;
        }
      } catch {
        continue;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw new Error("Could not acquire EA token lock — another process is refreshing");
}

async function releaseLock() {
  try {
    await fs.unlink(LOCK_PATH);
  } catch {
    /* already gone */
  }
}

/** Called once by linkEA.js after a successful browser login. */
async function saveConnection({ token, leagueId, leagueName }) {
  await writeStore({
    token,
    leagueId: Number(leagueId),
    leagueName: leagueName || null,
    linkedAt: new Date().toISOString(),
  });
}

async function getConnection() {
  const stored = await readStore();
  if (!stored) {
    throw new Error(
      `No EA connection found at ${STORE_PATH}. Run \`node linkEA.js\` first.`
    );
  }
  return stored;
}

/**
 * Save a rotated token. Skipped if the store no longer holds the token we
 * refreshed from: a refresh that outlives its timeout must not overwrite a
 * newer link.
 */
async function persistRotation(oldToken, newToken) {
  const current = await readStore();
  if (current?.token?.refreshToken !== oldToken.refreshToken) return;
  await writeStore({ ...current, token: newToken });
}

/**
 * The main entry point: returns a ready-to-use EA client with a valid token
 * and session, persisting any rotation that happened along the way.
 */
async function getConnectedClient() {
  return serialize(async () => {
    const stored = await getConnection();
    await acquireLock();
    try {
      // Re-read inside the lock — another process may have rotated already.
      const fresh = (await readStore()) || stored;
      const { token, session, client } = await withTimeout(
        (async () => {
          const token = await refreshToken(fresh.token);
          // Persist a rotation NOW, before any Blaze call. EA has already
          // retired the old refresh token, so if the login below throws or
          // times out, an unsaved rotation means a browser relink.
          if (token.refreshToken !== fresh.token.refreshToken || token.accessToken !== fresh.token.accessToken) {
            await persistRotation(fresh.token, token);
          }
          const session = fresh.session
            ? await refreshBlazeSession(token, fresh.session)
            : await retrieveBlazeSession(token);
          const client = await createEAClient(token, session);
          return { token, session, client };
        })(),
        CONNECT_TIMEOUT_MS,
        "EA connect"
      );

      if (session.sessionKey !== fresh.session?.sessionKey) {
        await writeStore({ ...fresh, token, session });
      }
      return { client, leagueId: fresh.leagueId, leagueName: fresh.leagueName };
    } finally {
      await releaseLock();
    }
  });
}

export {
  STORE_PATH,
  saveConnection,
  getConnection,
  getConnectedClient,
};
