// vodFrames.js: likely player close-ups from a saved Twitch stream.
//
// Uses the same web player route as twitchFrame.js. The first pass decodes only
// the key frames (Twitch sends one every two seconds), so a whole game stays cheap.
// Many close-ups last about a second, so the promising moments get a second,
// finer look through near().
import { spawn } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import sharp from "sharp";

const FFMPEG = process.env.FFMPEG_PATH || ffmpegStatic;
const CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko"; // Twitch web player's public client id
const MAX_FRAMES = 300; // most close-ups kept from one game
const WORKERS = 3;
const AROUND = 2.5; // seconds looked at on each side of a promising moment
const MAX_NEAR = 240; // most pictures kept from the finer look

const get = (url, opts = {}) => fetch(url, { ...opts, signal: AbortSignal.timeout(40_000) });

async function gql(query, variables) {
  const res = await get("https://gql.twitch.tv/gql", {
    method: "POST",
    headers: { "Client-ID": CLIENT_ID, "Content-Type": "text/plain" },
    body: JSON.stringify({ query, variables }),
  });
  return (await res.json().catch(() => null))?.data;
}

/** The longest recording that covers the game. Some streams restart, which leaves short pieces around it. */
export function pickVideo(videos, startedAt) {
  const start = Date.parse(startedAt);
  return (videos ?? [])
    .filter((v) => {
      const from = Date.parse(v.createdAt);
      return from < start + 75 * 60_000 && from + v.lengthSeconds * 1000 > start + 15 * 60_000 && v.lengthSeconds > 15 * 60;
    })
    .sort((a, b) => b.lengthSeconds - a.lengthSeconds)[0] ?? null;
}

export async function findVideo(login, startedAt) {
  const data = await gql("query($login:String!){user(login:$login){videos(first:20,sort:TIME){edges{node{id lengthSeconds createdAt}}}}}", { login });
  return pickVideo(data?.user?.videos?.edges?.map((e) => e.node), startedAt);
}

/** The recording's pieces: where each starts, and its address. */
export function readPlaylist(text, base) {
  const parts = [];
  let at = 0, length = 0, map = null;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#EXT-X-MAP:")) map = new URL(/URI="([^"]+)"/.exec(line)[1], base).href;
    else if (line.startsWith("#EXTINF:")) length = parseFloat(line.slice(8)) || 0;
    else if (line && !line.startsWith("#")) { parts.push({ at, length, url: new URL(line, base).href, map }); at += length; }
  }
  return parts;
}

async function playlist(id) {
  const token = (await gql('query($id:ID!){videoPlaybackAccessToken(id:$id,params:{platform:"web",playerBackend:"mediaplayer",playerType:"site"}){value signature}}', { id }))?.videoPlaybackAccessToken;
  if (!token) throw new Error("Twitch gave no access to the recording");
  const u = new URL(`https://usher.ttvnw.net/vod/${id}.m3u8`);
  u.search = new URLSearchParams({ sig: token.signature, token: token.value, allow_source: "true" });
  const res = await get(u);
  if (!res.ok) throw new Error(`The recording would not open (HTTP ${res.status})`);
  const lines = (await res.text()).split("\n"), sizes = [];
  lines.forEach((l, i) => { if (l.startsWith("#EXT-X-STREAM-INF") && lines[i + 1]) sizes.push({ height: Number(/RESOLUTION=\d+x(\d+)/.exec(l)?.[1] ?? 0), url: lines[i + 1].trim() }); });
  sizes.sort((a, b) => a.height - b.height);
  const pick = sizes.find((s) => s.height >= 720) ?? sizes.at(-1);
  if (!pick) throw new Error("The recording has no video");
  return readPlaylist(await (await get(pick.url)).text(), pick.url);
}

/** Cuts ffmpeg's run of JPEGs into single pictures. */
export function splitJpegs(buffer) {
  const out = [];
  let from = 0;
  for (;;) {
    const end = buffer.indexOf(Buffer.from([0xff, 0xd9, 0xff, 0xd8]), from);
    if (end < 0) break;
    out.push(buffer.subarray(from, end + 2));
    from = end + 2;
  }
  if (buffer.length > from) out.push(buffer.subarray(from));
  return out;
}

/** The pictures in one piece of video: its key frames, or two a second. */
function pictures(piece, fine = false) {
  return new Promise((resolve, reject) => {
    const ff = spawn(FFMPEG, ["-loglevel", "error", "-threads", "1", ...(fine ? [] : ["-skip_frame", "nokey"]), "-i", "pipe:0", "-vsync", "0",
      "-vf", `${fine ? "fps=2," : ""}scale='min(1280,iw)':-2`, "-q:v", "3", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"]);
    const out = [];
    const timer = setTimeout(() => ff.kill("SIGKILL"), 40_000);
    ff.stdout.on("data", (d) => out.push(d));
    ff.stderr.on("data", () => {});
    ff.on("error", (e) => { clearTimeout(timer); reject(e); });
    ff.on("close", () => { clearTimeout(timer); resolve(splitJpegs(Buffer.concat(out))); });
    ff.stdin.on("error", () => { /* ffmpeg may stop reading early */ });
    ff.stdin.end(piece);
  });
}

/** How bright, how busy and how grassy the picture is above the scoreboard. */
export async function measure(jpeg) {
  const small = await sharp(jpeg).resize(64, 36, { fit: "fill" }).extract({ left: 0, top: 0, width: 64, height: 32 }).toColourspace("srgb").removeAlpha().raw().toBuffer();
  let grass = 0;
  for (let i = 0; i < small.length; i += 3) if (small[i + 1] > 25 && small[i + 1] > small[i] * 1.12 && small[i + 1] > small[i + 2] * 1.25) grass += 1;
  const g = await sharp(jpeg).resize(320, 180, { fit: "fill" }).extract({ left: 0, top: 0, width: 320, height: 160 }).greyscale().raw().toBuffer();
  let light = 0, busy = 0;
  for (let y = 1; y < 159; y += 1) for (let x = 1; x < 319; x += 1) {
    const i = y * 320 + x;
    light += g[i];
    if (Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - 320] - g[i + 320]) > 40) busy += 1;
  }
  return { light: light / (158 * 318), busy: busy / (158 * 318), grass: grass / (small.length / 3) };
}

/** Most close-ups have a blurred, calm background. One in front of a crowd is busier, but shows little grass; a wide play shows a lot. */
export const isCloseUp = ({ light, busy, grass }) => light > 65 && (busy < 0.165 || (busy < 0.24 && grass < 0.25));

/**
 * Every likely close-up in a recording: { frames: [{ at, jpeg }], looked, near }. `at` is in seconds.
 * near(times) looks again around those moments, twice a second, and resolves to more frames.
 */
export async function closeUps(id) {
  const parts = await playlist(id), maps = new Map();
  const bytes = async (url) => {
    const res = await get(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  };
  const look = async (pieces, { fine = false, wanted = () => true, most }) => {
    const queue = [...pieces], found = [];
    let looked = 0, lost = 0;
    await Promise.all(Array.from({ length: WORKERS }, async () => {
      while (queue.length) {
        const part = queue.shift();
        try {
          if (part.map && !maps.has(part.map)) maps.set(part.map, bytes(part.map));
          const video = await bytes(part.url);
          const shots = await pictures(part.map ? Buffer.concat([await maps.get(part.map), video]) : video, fine);
          for (const [i, jpeg] of shots.entries()) {
            const at = part.at + (fine ? i / 2 : (i * part.length) / shots.length);
            if (!wanted(at)) continue;
            looked += 1;
            const m = await measure(jpeg);
            if (isCloseUp(m)) found.push({ at: Math.round(at * 10) / 10, jpeg: Buffer.from(jpeg), busy: m.busy });
          }
        } catch { lost += 1; }
      }
    }));
    return { looked, lost, frames: found.sort((a, b) => a.busy - b.busy).slice(0, most).sort((a, b) => a.at - b.at) };
  };
  const { frames, looked, lost } = await look(parts, { most: MAX_FRAMES });
  if (!looked || lost > parts.length / 2) throw new Error("Most of the recording could not be read");
  const near = async (times) => (await look(
    parts.filter((p) => times.some((t) => t + AROUND > p.at && t - AROUND < p.at + p.length)),
    { fine: true, wanted: (at) => times.some((t) => Math.abs(t - at) <= AROUND), most: MAX_NEAR },
  )).frames;
  return { frames, looked, near };
}
