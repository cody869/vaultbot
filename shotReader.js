// shotReader.js: finds which close-ups show one of the players who still need art.
//
// Two reads per picture. The first looks at contact sheets of small pictures and
// names team and number. The second looks at one full picture without being told
// what the first one said. Only when both agree is the shot kept.
// The first read also points out players shown alone but turned away or cut off.
// Those moments are looked at again in finer steps.
//
// Env: ANTHROPIC_API_KEY required, PLAYER_SHOT_MODEL optional.
import Anthropic from "@anthropic-ai/sdk";
import sharp from "sharp";
import { DEFAULT_MODEL } from "./scorebugReader.js";

const CELL = { w: 480, h: 270, across: 3, per: 12 };
const KEEP = 3; // shots offered per player per game
const TRIES = 6; // full-size reads spent on one player
const APART = 6; // seconds between two shots of the same player, so they differ
const SUPPORTS_FALLBACKS = /^claude-(opus-5|fable-5|mythos-5|sonnet-5-5)/;

const RULES = `Pictures come from a stream of an American football video game (EA Sports Madden NFL). They are searched for a good portrait of ONE player.

A good picture shows the front of one player who is clearly the main subject, standing, walking, kneeling or celebrating, with his jersey number readable on his chest.

Never accept:
- A huddle: players gathered in a circle or bent over each other, or the quarterback leaning in to call the play, usually with teammates' helmets or backs in the foreground. This is a huddle even when one player is large, sharp and facing the camera.
- A player seen from behind, or only from the side with no number on his chest.
- Menus, play-call screens, or a fading transition over the player. A banner low in the picture is fine when his helmet and number are clear of it.
- Wide shots of a play, tackles and piles, the crowd, referees or coaches.

Read the number from the jersey itself. Never work it out from a name, the scoreboard or a caption, and never guess a digit.`;

const object = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const TEAM = { type: "string", enum: ["away", "home", "unclear"] };
const SHEET = object({ finds: { type: "array", items: object({ cell: { type: "integer" }, team: TEAM, number: { type: "integer" } }) },
  moments: { type: "array", items: object({ cell: { type: "integer" }, team: TEAM, number: { type: ["integer", "null"] } }) } });
const SHOT = object({
  team: TEAM,
  number: { type: ["integer", "null"] },
  facing: { type: "string", enum: ["front", "side", "back"] },
  huddle: { type: "boolean" },
  covered: { type: "boolean" },
  quality: { type: "integer", enum: [1, 2, 3, 4, 5] },
  box: object({ left: { type: "integer" }, top: { type: "integer" }, right: { type: "integer" }, bottom: { type: "integer" } }),
});

let client = null;
async function ask(images, text, schema, usage) {
  client ||= new Anthropic();
  const model = process.env.PLAYER_SHOT_MODEL || DEFAULT_MODEL;
  const request = {
    model, max_tokens: 4000, system: RULES,
    output_config: { effort: "low", format: { type: "json_schema", schema } },
    messages: [{ role: "user", content: [...images.map((i) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: i.toString("base64") } })), { type: "text", text }] }],
  };
  const res = SUPPORTS_FALLBACKS.test(model)
    ? await client.beta.messages.create({ ...request, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
    : await client.messages.create(request);
  usage.model = model;
  usage.reads += 1;
  usage.input += res.usage?.input_tokens ?? 0;
  usage.output += res.usage?.output_tokens ?? 0;
  if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") return null;
  try { return JSON.parse(res.content.find((b) => b.type === "text")?.text); } catch { return null; }
}

/** Twelve numbered small pictures on one sheet. */
export async function sheet(frames) {
  const cells = await Promise.all(frames.map(async (f, i) => ({
    left: (i % CELL.across) * CELL.w, top: Math.floor(i / CELL.across) * CELL.h,
    input: await sharp(f.jpeg).resize(CELL.w - 4, CELL.h - 4, { fit: "fill" })
      .composite([{ left: 0, top: 0, input: Buffer.from(`<svg width="44" height="30"><rect width="44" height="30"/><text x="22" y="23" font-size="22" font-weight="700" text-anchor="middle" fill="#ff0" font-family="sans-serif">${i + 1}</text></svg>`) }]).toBuffer(),
  })));
  return sharp({ create: { width: CELL.across * CELL.w, height: Math.ceil(frames.length / CELL.across) * CELL.h, channels: 3, background: "#000" } }).composite(cells).jpeg({ quality: 85 }).toBuffer();
}

const teams = (job) => `The away team is the ${job.away}. The home team is the ${job.home}. Tell them apart by helmet logo and jersey.`;

export const readSheet = async (frames, job, usage) => (await ask([await sheet(frames)],
  `${teams(job)}\nEach small picture has its number in the top left corner. In finds, list the good pictures with the player's team and jersey number. In moments, list the pictures that are not good enough but show one player up close as the clear subject, outside any huddle, who may turn to the camera a moment earlier or later. Give his number only when you can read it, otherwise null. Most sheets have neither, and then both lists are empty.`, SHEET, usage)) ?? { finds: [], moments: [] };

export const readShot = (frame, job, usage) => ask([frame.jpeg],
  `${teams(job)}\nDescribe the main player in this picture. covered is true when a menu, banner or transition lies over his helmet or number. quality is 1 to 5: how good this is as a portrait of him alone (sharp, large, well lit, whole helmet and chest in view). box is where he is, from his helmet down to where he leaves the picture or something hides him, such as a banner or the scoreboard, on a scale from 0 to 1000 across and 0 to 1000 down.`, SHOT, usage);

/** Whether the second look confirms the shot. */
export const isGood = (shot, find) => !!shot && shot.team === find.team && shot.number === find.number
  && shot.facing === "front" && !shot.huddle && !shot.covered && shot.quality >= 3;

/** The part to keep: the player with some room, and never the scoreboard or the gamertag strips at the edges. */
export function cropBox({ left, top, right, bottom }, width, height) {
  const y0 = 0.05 * height, y1 = 0.86 * height;
  const side = (n, size) => Math.min(1000, Math.max(0, n)) * size / 1000;
  const l = side(Math.min(left, right), width), r = side(Math.max(left, right), width);
  const t = side(Math.min(top, bottom), height), b = side(Math.max(top, bottom), height);
  const room = 0.12 * Math.max(r - l, b - t);
  const y = Math.max(y0, t - room), h = Math.min(y1, b) - y; // no room below, where banners sit
  const w = Math.min(width, Math.max(r - l + 2 * room, h * 0.75));
  const x = Math.min(width - w, Math.max(0, (l + r) / 2 - w / 2));
  if (h < height * 0.25 || w < 120) return null;
  return { left: Math.floor(x), top: Math.ceil(y), width: Math.floor(w), height: Math.floor(h) };
}

/**
 * The best shots of each wanted player in one game.
 * job: { home, away, targets: [{ roster_id, team, number }] }, frames: [{ at, jpeg }].
 * near(times), when given, fetches more frames around those moments.
 * Returns { shots: [{ roster_id, at, quality, jpeg }], usage }.
 */
export async function findShots(job, frames, { looks = readSheet, closer = readShot, near } = {}) {
  const usage = { reads: 0, input: 0, output: 0 }, wanted = new Map();
  for (const t of job.targets) {
    const side = t.team === job.home ? "home" : t.team === job.away ? "away" : null;
    if (side && /^\d{1,2}$/.test(t.number ?? "")) wanted.set(`${side} ${Number(t.number)}`, { ...t, finds: [] });
  }
  const again = new Set();
  const read = async (list) => {
    for (let i = 0; i < list.length; i += CELL.per) {
      const batch = list.slice(i, i + CELL.per), { finds, moments } = await looks(batch, job, usage);
      for (const f of finds) {
        const frame = batch[f.cell - 1], who = wanted.get(`${f.team} ${f.number}`);
        if (frame && who) { who.finds.push({ ...f, frame }); again.add(frame.at); }
      }
      // A player whose number shows and who is not wanted needs no second look.
      for (const m of moments) {
        const frame = batch[m.cell - 1];
        if (frame && (m.number === null || m.team === "unclear" || wanted.has(`${m.team} ${m.number}`))) again.add(frame.at);
      }
    }
  };
  await read(frames);
  if (near && again.size) {
    try { await read(await near([...again])); } catch (err) { console.error(`[SHOTS] the closer look failed: ${err.message}`); }
  }
  const shots = [];
  for (const who of wanted.values()) {
    const good = [];
    // Spread the reads over the game: one from each moment first, then the rest.
    who.finds.sort((a, b) => a.frame.at - b.frame.at);
    const moments = who.finds.map((f, i, all) => ({ f, first: i === 0 || f.frame.at - all[i - 1].frame.at > APART }));
    for (const { f } of moments.sort((a, b) => b.first - a.first).slice(0, TRIES)) {
      const shot = await closer(f.frame, job, usage);
      if (isGood(shot, f)) good.push({ at: f.frame.at, quality: shot.quality, box: shot.box, jpeg: f.frame.jpeg });
    }
    const kept = [];
    for (const g of good.sort((a, b) => b.quality - a.quality)) {
      if (kept.length === KEEP || kept.some((k) => Math.abs(k.at - g.at) <= APART)) continue;
      const { width, height } = await sharp(g.jpeg).metadata(), area = cropBox(g.box, width, height);
      if (area) kept.push({ roster_id: who.roster_id, at: g.at, quality: g.quality, jpeg: await sharp(g.jpeg).extract(area).jpeg({ quality: 92 }).toBuffer() });
    }
    shots.push(...kept);
  }
  return { shots, usage };
}
