// Run: node --test playerShots.test.js
// Finding player close-ups on streams, without a network or an AI.
import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
process.env.BASE44_APP_ID = "app";
const { isCloseUp, measure, pickVideo, readPlaylist, splitJpegs } = await import("./vodFrames.js");
const { cropBox, findShots, isGood, sheet } = await import("./shotReader.js");
const { scanNext } = await import("./shotWatcher.js");

const jpeg = await sharp({ create: { width: 1280, height: 720, channels: 3, background: "#3a7a3a" } }).jpeg().toBuffer();
const job = { scan: "s", login: "x", started_at: "2027-01-01T18:00:00Z", home: "Bears", away: "Jets", targets: [{ roster_id: 7, team: "Bears", number: "9" }, { roster_id: 8, team: "Jets", number: "11" }, { roster_id: 9, team: "Jets", number: "" }] };
const frames = (n, step = 20) => Array.from({ length: n }, (_, i) => ({ at: i * step, jpeg }));
const fine = { team: "home", number: 9, facing: "front", huddle: false, covered: false, quality: 4, box: { left: 300, top: 100, right: 600, bottom: 900 } };

test("the recording that covers the game wins over pieces and other days", () => {
  const v = (id, createdAt, minutes) => ({ id, createdAt, lengthSeconds: minutes * 60 });
  const list = [v("next day", "2027-01-02T18:00:00Z", 90), v("piece", "2027-01-01T17:59:00Z", 3), v("game", "2027-01-01T18:20:00Z", 52), v("before", "2027-01-01T15:00:00Z", 120)];
  assert.equal(pickVideo(list, job.started_at).id, "game");
  assert.equal(pickVideo([list[0]], job.started_at), null);
  assert.equal(pickVideo(undefined, job.started_at), null);
});

test("playlist pieces keep their time, address and header", () => {
  const p = readPlaylist('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:10.000,\n0.mp4\n#EXTINF:8.5,\n1.mp4\n', "https://v.test/a/x.m3u8");
  assert.deepEqual(p.map((x) => [x.at, x.url, x.map]), [[0, "https://v.test/a/0.mp4", "https://v.test/a/init.mp4"], [10, "https://v.test/a/1.mp4", "https://v.test/a/init.mp4"]]);
  assert.equal(splitJpegs(Buffer.concat([jpeg, jpeg, jpeg])).length, 3);
  assert.equal(splitJpegs(Buffer.alloc(0)).length, 0);
});

test("calm bright pictures are close-ups, busy or dark ones are not", async () => {
  assert.ok(isCloseUp(await measure(jpeg)));
  const noise = await sharp({ create: { width: 320, height: 180, channels: 3, background: "#777", noise: { type: "gaussian", mean: 128, sigma: 90 } } }).jpeg().toBuffer();
  assert.ok(!isCloseUp(await measure(noise)));
  assert.ok(!isCloseUp({ light: 20, busy: 0.05, grass: 0 }));
  // In front of a crowd: busier, little grass. A wide play: as busy, mostly grass.
  assert.ok(isCloseUp({ light: 68, busy: 0.18, grass: 0.19 }));
  assert.ok(!isCloseUp({ light: 68, busy: 0.18, grass: 0.5 }));
  assert.ok((await measure(jpeg)).grass > 0.9);
});

test("huddles, backs, menus, poor shots and disagreements are refused", () => {
  const find = { team: "home", number: 9 };
  assert.ok(isGood(fine, find));
  for (const bad of [{ huddle: true }, { facing: "back" }, { facing: "side" }, { covered: true }, { quality: 2 }, { number: 8 }, { number: null }, { team: "away" }]) assert.ok(!isGood({ ...fine, ...bad }, find), JSON.stringify(bad));
  assert.ok(!isGood(null, find));
});

test("the crop never includes the scoreboard or the strip along the top", () => {
  for (const box of [fine.box, { left: 0, top: 0, right: 1000, bottom: 1000 }, { left: 990, top: 0, right: 700, bottom: 950 }, { left: -50, top: 200, right: 200, bottom: 1300 }]) {
    const c = cropBox(box, 1280, 720);
    assert.ok(c.top >= 36 && c.top + c.height <= 620 && c.left >= 0 && c.left + c.width <= 1280, JSON.stringify(c));
  }
  assert.equal(cropBox({ left: 400, top: 900, right: 500, bottom: 1000 }, 1280, 720), null);
});

test("at most three different moments per player, only wanted players", async () => {
  let closer = 0;
  const looks = async (batch) => ({ finds: batch.flatMap((_, i) => [{ cell: i + 1, team: "home", number: 9 }, { cell: i + 1, team: "home", number: 50 }]).concat({ cell: 99, team: "home", number: 9 }), moments: [] });
  const r = await findShots(job, frames(30), { looks, closer: async () => { closer += 1; return fine; } });
  assert.deepEqual([r.shots.length, closer, new Set(r.shots.map((s) => s.roster_id)).size], [3, 6, 1]);
  const near = await findShots(job, frames(5, 2), { looks, closer: async () => fine });
  assert.equal(near.shots.length, 2);
  assert.equal((await findShots(job, frames(5), { looks, closer: async () => ({ ...fine, huddle: true }) })).shots.length, 0);
  assert.deepEqual((({ width, height }) => [width, height])(await sharp(await sheet(frames(7))).metadata()), [1440, 810]);
});

test("promising moments are looked at again, other players are not", async () => {
  const moments = [{ cell: 1, team: "home", number: 9 }, { cell: 2, team: "unclear", number: null }, { cell: 3, team: "home", number: 50 }, { cell: 99, team: "home", number: 9 }];
  let asked = null, sheets = 0;
  const looks = async () => { sheets += 1; return sheets === 1 ? { finds: [], moments } : { finds: [{ cell: 1, team: "home", number: 9 }], moments }; };
  const near = async (times) => { asked = times; return [{ at: 1.5, jpeg }]; };
  const r = await findShots(job, frames(4), { looks, closer: async () => fine, near });
  assert.deepEqual([asked, sheets, r.shots.map((s) => s.at)], [[0, 20], 2, [1.5]]);
  sheets = 0;
  const failed = await findShots(job, frames(4), { looks, closer: async () => fine, near: async () => { throw new Error("x"); } });
  assert.equal(failed.shots.length, 0);
});

test("a scan always reports back, whatever goes wrong", async () => {
  const run = async (over) => {
    const calls = [];
    const vault = async (op, p) => { calls.push([op, p]); if (op === "save" && over.saveFails) throw new Error("full"); return op === "next" ? over.job ?? job : {}; };
    const said = await scanNext({ vault, video: async () => ({ id: "1" }), frames: async () => ({ frames: [], looked: 5 }), find: async () => ({ shots: [{ roster_id: 7, at: 3, jpeg }], usage: { reads: 1 } }), ...over });
    return [said, calls.map(([op, p]) => (op === "done" ? `done ${p.ok}` : op)).join(",")];
  };
  assert.deepEqual(await run({}), ["scanned", "next,save,done true"]);
  assert.deepEqual(await run({ saveFails: true }), ["scanned", "next,save,done true"]);
  assert.deepEqual(await run({ job: { off: true } }), ["nothing to do", "next"]);
  assert.deepEqual(await run({ video: async () => null }), ["no recording", "next,done false"]);
  assert.deepEqual(await run({ frames: async () => { throw new Error("x"); } }), ["failed", "next,done false"]);
});
