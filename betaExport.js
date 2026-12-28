/*
 * Sends the Vault beta its own copy of every Madden export.
 *
 * Set BETA_EXPORT_URL to the address from Commissioner -> EA imports. Leave it
 * unset to send nothing. That address works like a password, so it is never logged.
 *
 * Copies go out one at a time, in order, in the background. The real export does
 * not wait for them, so a slow or broken beta cannot hold it up or fail it.
 */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export function createBetaExport(address, { timeoutMs = 60000, retryMs = 1000, maxQueued = 250, tag = "[EA]", log = console } = {}) {
  let url = null;
  try {
    if (address?.trim()) url = new URL(address.trim());
  } catch {
    // Reported below with every other unusable address.
  }
  if (address?.trim() && url?.protocol !== "https:") {
    log.warn(`${tag} BETA_EXPORT_URL is not a valid https address, so the beta gets no copies.`);
    url = null;
  }
  const queue = [];
  let running = null;

  // Returns null once delivered, otherwise why not.
  async function deliver(body) {
    let problem;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await wait(retryMs * 2 ** (attempt - 1));
      try {
        const res = await fetch(url, {
          method: "POST",
          body,
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = (await res.text()).slice(0, 200);
        if (res.ok) return null;
        problem = { reason: `${res.status} ${text}`, stop: res.status === 401 };
        if (res.status !== 429 && res.status < 500) return problem;
      } catch (e) {
        problem = { reason: e.name === "TimeoutError" ? "timed out" : e.cause?.code || e.name, stop: true };
      }
    }
    return problem;
  }

  async function drain() {
    while (queue.length) {
      const { label, body } = queue.shift();
      const problem = await deliver(body);
      if (!problem) continue;
      log.warn(`${tag} beta copy of ${label} failed: ${problem.reason}`);
      // Unreachable or refusing the address: the rest would fail the same way.
      if (problem.stop && queue.length) {
        log.warn(`${tag} skipped ${queue.length} more beta copies.`);
        queue.length = 0;
      }
    }
    running = null;
  }

  return {
    send(label, body) {
      if (!url) return;
      if (queue.length >= maxQueued) {
        log.warn(`${tag} beta copy of ${label} skipped: too many waiting.`);
        return;
      }
      queue.push({ label, body });
      running ||= drain();
    },
    // For tests: resolves once everything queued has been tried.
    idle: async () => { await running; },
  };
}
