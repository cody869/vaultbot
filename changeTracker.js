// changeTracker.js — lets polling reads reuse the last copy of a table until
// the Vault says that table changed.
//
// WHY: the watchers re-read whole collections every minute, day and night. On
// Supabase that was most of the project's function calls and outgoing data,
// nearly all of it rows the bot already had. The Vault now answers one small
// question instead (GET /api/apps/:app/changes): a stamp per table that is
// different whenever the table's rows are.
//
// Reads opt in one at a time with list(..., { reuse: true }). Never opt in a
// read that decides whether something was already posted or claimed: a reused
// copy can be about a minute behind another container's write. Those stay live.
//
// If the stamps can't be read, every caller falls back to a normal live read.
//
// No imports on purpose, like base44Pacer.js: vault.js and fantasyStore.js both
// use this module.
//
//   VAULT_REUSE_READS   optional — set to "off" to always read live

const CHECK_MS = 45_000; // under the watchers' 60s tick, so each tick gets a new check
const RETRY_MS = 60_000; // after a failed check
const UNSUPPORTED_MS = 10 * 60_000; // the Vault has no change check (Base44, or not deployed yet)
const MAX_AGE_MS = 24 * 60 * 60_000; // read again daily no matter what
const MAX_COPIES = 200;

export function createChangeTracker({ now = Date.now, log = console, enabled = true } = {}) {
  let source = null;
  let stamps = null;
  let nextCheckAt = 0;
  let checking = null;
  let working = null; // last logged state
  const copies = new Map(); // key -> { entity, stamp, at, text }
  const writes = new Map(); // entity -> how many times forget() was called

  function report(ok, reason) {
    if (working === ok) return;
    working = ok;
    if (ok) log.log("[CHANGES] reusing unchanged tables between reads");
    else log.warn(`[CHANGES] change check unavailable (${reason}) — reading live`);
  }

  async function check() {
    try {
      const { status, body } = await source();
      const tables = body?.tables;
      if (status === 200 && tables && typeof tables === "object" && !Array.isArray(tables)) {
        stamps = tables;
        nextCheckAt = now() + CHECK_MS;
        report(true);
        return;
      }
      stamps = null;
      nextCheckAt = now() + (status === 404 || status === 200 ? UNSUPPORTED_MS : RETRY_MS);
      report(false, `HTTP ${status}`);
    } catch (err) {
      stamps = null;
      nextCheckAt = now() + RETRY_MS;
      report(false, err.message);
    }
  }

  async function currentStamps() {
    if (!enabled || !source) return null;
    if (now() >= nextCheckAt) {
      checking ??= check().finally(() => { checking = null; });
    }
    if (checking) await checking;
    return stamps;
  }

  return {
    /** `fn` asks the Vault for its stamps and resolves to { status, body }. */
    setSource(fn) { source = fn; },

    /**
     * The rows `load` returned last time if `entity` hasn't changed since,
     * otherwise a new `load()`. `key` must identify the exact read.
     */
    async read(entity, key, load) {
      const stamp = (await currentStamps())?.[entity];
      if (typeof stamp !== "string") return load();

      const copy = copies.get(key);
      // Parsed anew each time: callers may change the rows they are given.
      if (copy && copy.stamp === stamp && now() - copy.at < MAX_AGE_MS) return JSON.parse(copy.text);

      // The stamp was taken before this read, so a change that lands in
      // between only costs one extra read later. It can't be missed.
      const before = writes.get(entity) || 0;
      const rows = await load();
      if ((writes.get(entity) || 0) === before) {
        copies.delete(key);
        copies.set(key, { entity, stamp, at: now(), text: JSON.stringify(rows) });
        if (copies.size > MAX_COPIES) copies.delete(copies.keys().next().value);
      }
      return rows;
    },

    /** Call after the bot writes to `entity`, so its next read is live. */
    forget(entity) {
      writes.set(entity, (writes.get(entity) || 0) + 1);
      for (const [key, copy] of copies) if (copy.entity === entity) copies.delete(key);
    },
  };
}

export const changes = createChangeTracker({ enabled: process.env.VAULT_REUSE_READS !== "off" });
