/*
 * Posts the Vault beta's deadline reminders.
 *
 * The beta decides what is due and keeps one record per reminder, so a moved
 * deadline moves its reminder. This file only delivers: ask, claim, post, report.
 *
 * Off unless REMINDER_CHANNEL_ID is set. Uses the key in BETA_EXPORT_URL. The beta
 * also has its own switch, and sends nothing until that is On.
 *
 * A reminder is never posted twice. It is claimed before it is posted, and if we
 * can't tell whether Discord took it, it is left for staff to check.
 */
import { randomUUID } from "node:crypto";

const FROM = "/ea-import/";
const TO = "/deadline-reminders/";
const UNKNOWN_MESSAGE = 10008;

// Discord answered and said no, so nothing was posted.
const refused = (e) => typeof e?.status === "number" && e.status >= 400 && e.status < 500;

export function createBetaReminders({ address, channelId, scheduleChannelId, discord, run = randomUUID(), timeoutMs = 20000, log = console }) {
  let url = null;
  if (channelId?.trim()) {
    try {
      if (address?.includes(FROM)) url = new URL(address.trim().replace(FROM, TO));
    } catch {
      // Reported below.
    }
    if (url?.protocol !== "https:") {
      log.warn("[REMINDERS] BETA_EXPORT_URL is not an EA import address, so no reminders will be posted.");
      url = null;
    }
  }
  const tried = new Set(); // reminders this process has already handed to Discord
  const unreported = [];
  let busy = null;

  async function ask(body) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`the beta answered ${res.status}`);
    return res.json();
  }
  // A report the beta didn't get is kept and sent before anything else next time.
  async function flush() {
    while (unreported.length) {
      const r = unreported[0];
      await ask(r);
      unreported.shift();
      // The beta's record guards it from here, so staff can have it sent again.
      tried.delete(`r${r.season}-${r.week}-${r.kind}`);
    }
  }

  async function deliver(r) {
    const { season, week, kind, target } = r;
    const ref = { season, week, kind, target };
    const content = scheduleChannelId ? r.text.replaceAll("#schedule", `<#${scheduleChannelId}>`) : r.text;
    const report = (result, more = {}) => unreported.push({ action: "report", ...ref, result, ...more });
    if (r.edit) {
      try {
        await discord.edit(r.edit.channel_id, r.edit.message_id, content);
        report("edited");
      } catch (e) {
        if (e?.code === UNKNOWN_MESSAGE) report("gone");
        else log.warn(`[REMINDERS] could not correct the Week ${week} ${kind} reminder: ${e.message}`);
      }
      return;
    }
    const key = `r${season}-${week}-${kind}`;
    if (tried.has(key)) return;
    if (!(await ask({ action: "claim", ...ref })).go) return;
    tried.add(key);
    try {
      const messageId = await discord.send(channelId.trim(), content, key);
      report("sent", { message_id: messageId, channel_id: channelId.trim() });
      log.log(`[REMINDERS] posted the Week ${week} ${kind} reminder`);
    } catch (e) {
      report(refused(e) ? "failed" : "unsure", { problem: String(e.message).slice(0, 200) });
      log.warn(`[REMINDERS] Week ${week} ${kind} reminder: ${e.message}`);
    }
  }

  async function pass() {
    try {
      await flush();
      const { reminders = [] } = await ask({ action: "due" });
      for (const r of reminders) {
        await deliver(r);
        await flush();
      }
    } catch (e) {
      log.warn(`[REMINDERS] ${e.message}. Trying again on the next check.`);
    }
  }

  return {
    enabled: !!url,
    // One check at a time.
    check: () => (url ? (busy ||= pass().finally(() => { busy = null; })) : Promise.resolve()),
  };
}

export function startBetaReminders(client) {
  const reminders = createBetaReminders({
    address: process.env.BETA_EXPORT_URL,
    channelId: process.env.REMINDER_CHANNEL_ID,
    scheduleChannelId: process.env.SCHEDULE_CHANNEL_ID || "468580053865725994",
    discord: {
      async send(channelId, content, nonce) {
        const channel = await client.channels.fetch(channelId);
        // Discord ignores a second message with the same nonce for a few minutes.
        const m = await channel.send({ content, nonce, enforceNonce: true, allowedMentions: { parse: [] } });
        return m.id;
      },
      async edit(channelId, messageId, content) {
        const channel = await client.channels.fetch(channelId);
        await channel.messages.edit(messageId, { content, allowedMentions: { parse: [] } });
      },
    },
  });
  if (!reminders.enabled) return;
  console.log("[REMINDERS] deadline reminders from the beta are on");
  setTimeout(reminders.check, 40_000);
  setInterval(reminders.check, 120_000);
}
