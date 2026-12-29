// Native capture + store media: the pure parts (no device, ffmpeg or Chrome).
// The end-to-end encode is test/store-render.mjs (`npm run test:store`).
//
//   npx tsx --test test/store-media.mjs      (part of `npm test`)
import assert from "node:assert/strict";
import { test } from "node:test";
import { clampSpans, sourceSpanAt, DEFAULT_PLAN_OPTIONS, minCaptionedSceneMs, durationWindow, fitPlans, frameTime, planScene, resolveHolds, resolveRamps, resolveTrim, stillViolations } from "../src/store/plan.ts";
import { checkStoreImage, checkStoreVideo, readImageHeader } from "../src/store/validate.ts";
import { STORE_VIDEO_PRESETS, STORE_SCREENSHOT_PRESETS, PLAY_FEATURE_GRAPHIC, posterTimeCode } from "../src/store/presets.ts";
import { parseMaestroCommands } from "../src/native/maestro.ts";
import { quietClipReason, toClipMarks } from "../src/native/record.ts";
import { adbInputText, IosSimulator, parseAdbDevices, parseSimctlDevices, parseWmSize, pickSimulator } from "../src/native/device.ts";
import { markup, shotLayout, videoLayout, videoOverlayHtml } from "../src/store/render-html.ts";
import { clipRect, defaultTrim, repairStills, sceneFilter, unionRect, videoScenes } from "../src/store/video.ts";
import { StoreProjectSchema } from "../src/types.ts";

/** Output-time still spans of a plan, given input still spans. */
function outStills(plan, freezes) {
  const out = [];
  let t = 0;
  for (const s of plan.segments) {
    const d = (s.toMs - s.fromMs) / s.rate;
    for (const f of freezes) {
      const a = Math.max(f.startMs, s.fromMs);
      const b = Math.min(f.endMs, s.toMs);
      if (b > a) out.push({ startMs: t + (a - s.fromMs) / s.rate, endMs: t + (b - s.fromMs) / s.rate });
    }
    t += d;
  }
  // merge touching pieces (one still across segment boundaries)
  out.sort((x, y) => x.startMs - y.startMs);
  const merged = [];
  for (const o of out) {
    const last = merged[merged.length - 1];
    if (last && o.startMs - last.endMs < 1) last.endMs = Math.max(last.endMs, o.endMs);
    else merged.push({ ...o });
  }
  return merged;
}

test("no still longer than maxStillMs survives the plan unless it is a hold", () => {
  const freezes = [
    { startMs: 1000, endMs: 4000 }, // 3 s spinner-less wait
    { startMs: 6000, endMs: 6500 }, // short pause: fine as is
    { startMs: 8000, endMs: 10000 }, // result landing: held
  ];
  const plan = planScene({
    durationMs: 12000,
    freezes,
    ramps: [{ startMs: 4500, endMs: 6000, rate: 4 }],
    holds: [{ startMs: 8000, endMs: 9200 }],
  });
  const stills = outStills(plan, freezes);
  const bad = stillViolations(stills, plan.holdsOut, DEFAULT_PLAN_OPTIONS.maxStillMs, 0);
  assert.deepEqual(bad, [], JSON.stringify({ stills, holds: plan.holdsOut, segs: plan.segments }));
  // The 3 s still now lasts stillKeepMs.
  const first = plan.segments.find((s) => s.kind === "still" && s.fromMs === 1000);
  assert.ok(first);
  assert.ok(Math.abs((first.toMs - first.fromMs) / first.rate - DEFAULT_PLAN_OPTIONS.stillKeepMs) < 1);
  // The 4x ramp is capped at the viewer limit (3x); the hold plays 1x.
  assert.equal(plan.segments.find((s) => s.fromMs === 4500).rate, DEFAULT_PLAN_OPTIONS.maxRate);
  assert.ok(plan.segments.some((s) => s.kind === "hold" && s.rate === 1));
  // The 1.2 s hold is stretched to minHoldMs (1.5 s); the 0.5 s of landing left is under maxStillMs and plays 1x.
  assert.ok(plan.segments.some((s) => s.kind === "hold" && s.fromMs === 8000 && s.toMs === 8000 + DEFAULT_PLAN_OPTIONS.minHoldMs));
  assert.ok(!plan.segments.some((s) => s.kind === "still" && s.fromMs >= 8000));
});

test("viewer pacing: a hold is never clipped by the scene's cut", () => {
  // Cut ends 600 ms after the result lands; the 2.2 s hold must survive.
  const p = planScene({ durationMs: 8000, trim: { startMs: 0, endMs: 4600 }, freezes: [], ramps: [], holds: [{ startMs: 4000, endMs: 6200 }] });
  const hold = p.segments.find((s) => s.kind === "hold");
  assert.equal(hold.toMs - hold.fromMs, 2200);
  // Past the clip's last frame, the rest is a tail hold.
  const q = planScene({ durationMs: 5000, freezes: [], ramps: [], holds: [{ startMs: 4000, endMs: 6000 }] });
  assert.ok(q.tailHoldMs >= 1000, String(q.tailHoldMs));
});

test("viewer pacing: results readable, motion never rushed, captions get reading time", () => {
  // A 0.6 s result hold becomes 1.5 s.
  const p = planScene({ durationMs: 6000, freezes: [], ramps: [], holds: [{ startMs: 3000, endMs: 3600 }] });
  const hold = p.segments.find((s) => s.kind === "hold");
  assert.equal(hold.toMs - hold.fromMs, 1500);
  // Squeezing 30 s of motion into 20 s would need x1.5 on 1x footage: fine. Into 10 s: refused.
  const long = planScene({ durationMs: 30000, freezes: [], ramps: [], holds: [] });
  assert.ok(fitPlans([long], 0, { maxMs: 20000 }, "speed").speedFactor < 3);
  assert.throws(() => fitPlans([long], 0, { maxMs: 9000 }, "speed"), /viewer limit/);
  // Caption reading floor.
  assert.equal(minCaptionedSceneMs(undefined), 0);
  assert.equal(minCaptionedSceneMs("Or *snap it.*"), 3000);
  assert.ok(minCaptionedSceneMs("Every number, *one tap to fix,* even the portion size") > 3000);
});

test("plan output length = sum of segments + tail hold, and trim bounds it", () => {
  const plan = planScene({ durationMs: 10000, trim: { startMs: 2000, endMs: 7000 }, freezes: [], ramps: [], holds: [], tailHoldMs: 900 });
  assert.equal(plan.segments.length, 1);
  assert.deepEqual([plan.segments[0].fromMs, plan.segments[0].toMs], [2000, 7000]);
  assert.equal(plan.outMs, 5900);
  assert.ok(plan.holdsOut.some((h) => h.endMs === 5900));
});

test("stillKeepMs 0 cuts long stills out entirely", () => {
  const plan = planScene({
    durationMs: 6000,
    freezes: [{ startMs: 2000, endMs: 5000 }],
    ramps: [],
    holds: [],
    options: { stillKeepMs: 0 },
  });
  assert.equal(plan.outMs, 3000);
});

test("fitPlans: too short fails loudly, too long speeds non-hold time only when asked", () => {
  const p = planScene({ durationMs: 20000, freezes: [], ramps: [], holds: [{ startMs: 0, endMs: 2000 }] });
  assert.throws(() => fitPlans([p], 0, { minMs: 25000 }, "speed"), /at least 25 s/);
  assert.throws(() => fitPlans([p], 2000, { maxMs: 15000 }, "fail"), /at most 15 s/);
  const fit = fitPlans([p], 2000, { maxMs: 15000 }, "speed");
  assert.ok(fit.totalMs <= 15000, String(fit.totalMs));
  assert.ok(fit.speedFactor > 1);
  assert.equal(fit.plans[0].segments.find((s) => s.kind === "hold").rate, 1);
});

test("ramps/holds resolve from Maestro labels and command types, and fail loudly when missing", () => {
  const marks = [
    { command: "tapOn", startMs: 500, endMs: 900 },
    { command: "inputText", label: "typing", startMs: 1000, endMs: 4000 },
    { command: "assertVisible", label: "receipt", startMs: 4200, endMs: 4400 },
  ];
  const scene = {
    id: "voice",
    flow: "f.yaml",
    ramps: [{ label: "typing", rate: 6 }, { command: "tapOnCommand" }],
    holds: [{ label: "receipt", afterMs: 1200 }],
  };
  assert.deepEqual(resolveRamps(scene, marks, 4), [
    { startMs: 1000, endMs: 4000, rate: 6 },
    { startMs: 500, endMs: 900, rate: 4 },
  ]);
  assert.deepEqual(resolveHolds(scene, marks), [{ startMs: 4400, endMs: 5600 }]);
  assert.throws(() => resolveRamps({ ...scene, ramps: [{ label: "nope" }] }, marks, 4), /matches no recorded Maestro command.*typing/);
});

test("Maestro debug output → marks on the clip clock", () => {
  const json = JSON.stringify([
    { command: { launchAppCommand: { appId: "x" } }, metadata: { status: "COMPLETED", timestamp: 1_000_500, duration: 800 } },
    { command: { runScriptCommand: { script: "…" } } }, // no metadata: skipped
    { command: { inputTextCommand: { text: "two eggs", label: "typing" } }, metadata: { status: "COMPLETED", timestamp: 1_002_000, duration: 2500 } },
  ]);
  const t = parseMaestroCommands(json);
  assert.deepEqual(t.map((x) => [x.command, x.label]), [["launchApp", undefined], ["inputText", "typing"]]);
  const marks = toClipMarks(t, 1_000_000);
  assert.deepEqual(marks[1], { command: "inputText", label: "typing", startMs: 2000, endMs: 4500, status: "COMPLETED" });
  assert.deepEqual(defaultTrim(9000, marks), { startMs: 250, endMs: 5100 });
});

test("device discovery parsers", () => {
  const sims = parseSimctlDevices(
    JSON.stringify({
      devices: {
        "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [
          { udid: "A", name: "iPhone 17 Pro Max", state: "Shutdown", isAvailable: true },
          { udid: "B", name: "iPhone 16e", state: "Booted", isAvailable: true },
        ],
        "com.apple.CoreSimulator.SimRuntime.watchOS-27-0": [{ udid: "W", name: "Watch", state: "Booted", isAvailable: true }],
      },
    })
  );
  assert.equal(pickSimulator(sims).udid, "B"); // the watch is not an iOS device
  assert.equal(pickSimulator(sims, "iPhone 17 Pro Max").udid, "A");
  assert.throws(() => pickSimulator([...sims, { ...sims[1], udid: "C" }]), /2 booted iOS simulators/);
  assert.deepEqual(parseAdbDevices("List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\n\n"), ["emulator-5554"]);
  assert.deepEqual(parseWmSize("Physical size: 1080x2400\nOverride size: 720x1600\n"), { width: 720, height: 1600 });
  assert.equal(adbInputText("two eggs & a flat white"), "two%seggs%s\\&%sa%sflat%swhite");
});

test("store video spec: a correct encode passes, every violation is named", () => {
  const preset = STORE_VIDEO_PRESETS["app-store-preview"];
  const good = {
    streams: [
      { codec_type: "video", codec_name: "h264", profile: "High", level: 40, width: 886, height: 1920, pix_fmt: "yuv420p", field_order: "progressive", r_frame_rate: "30/1", avg_frame_rate: "30/1" },
      { codec_type: "audio", codec_name: "aac", channels: 2, sample_rate: "48000" },
    ],
    format: { duration: "18.000000", size: String(12 * 1048576) },
  };
  assert.deepEqual(checkStoreVideo(good, preset).errors, []);
  const bad = {
    streams: [{ ...good.streams[0], width: 1080, level: 42, r_frame_rate: "60/1", avg_frame_rate: "60/1", pix_fmt: "yuv444p" }],
    format: { duration: "31.2", size: "100" },
  };
  const errors = checkStoreVideo(bad, preset).errors.join("\n");
  for (const re of [/886x1920/, /level 4\.2/, /30 fps/, /yuv420p/, /no audio track/, /at most 30 s/]) assert.match(errors, re);
  // Play: short is only a warning (Google recommends 30 s–2 min).
  const play = STORE_VIDEO_PRESETS["play-promo-portrait"];
  const pr = checkStoreVideo({ ...good, streams: [{ ...good.streams[0], width: 1080 }, good.streams[1]] }, play);
  assert.deepEqual(pr.errors, []);
  assert.match(pr.warnings.join(), /recommended 30 s/);
});

function png(w, h, colorType = 2) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(0x0d0a1a0a, 4);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b[24] = 8;
  b[25] = colorType;
  return b;
}

test("store image spec: exact size, opaque RGB, Play aspect rule", () => {
  const ios = STORE_SCREENSHOT_PRESETS["ios-6.9"];
  assert.deepEqual(checkStoreImage(readImageHeader(png(1320, 2868)), 1000, ios).errors, []);
  assert.match(checkStoreImage(readImageHeader(png(1320, 2868, 6)), 1000, ios).errors.join(), /alpha/);
  assert.match(checkStoreImage(readImageHeader(png(1290, 2796)), 1000, ios).errors.join(), /1320x2868/);
  assert.deepEqual(checkStoreImage(readImageHeader(png(1024, 500)), 1000, PLAY_FEATURE_GRAPHIC).errors, []);
  assert.deepEqual(checkStoreImage(readImageHeader(png(1080, 1920)), 1000, STORE_SCREENSHOT_PRESETS["play-phone"]).errors, []);
});

test("layouts: fill for matching aspect, band/side otherwise; screenshots keep UI readable", () => {
  // iPhone 6.9" raw (1320x2868) on the 886x1920 App Preview: fill (crop a few px).
  const fill = videoLayout(886, 1920, 1320, 2868);
  assert.equal(fill.mode, "fill");
  // With a caption, never full-bleed: the caption gets its own band, off the app's UI.
  const captioned = videoLayout(886, 1920, 1320, 2868, "auto", "top", true);
  assert.equal(captioned.mode, "band");
  assert.ok(captioned.caption.y + captioned.caption.h <= captioned.video.y);
  assert.ok(fill.video.w >= 886 && fill.video.h >= 1920);
  assert.equal(videoLayout(1080, 1920, 1320, 2868).mode, "band");
  const side = videoLayout(1920, 1080, 1320, 2868);
  assert.equal(side.mode, "side");
  assert.ok(side.video.x > side.caption.x + side.caption.w - 1);
  const shot = shotLayout(1320, 2868, 1320, 2868);
  assert.ok(shot.screenFraction >= 0.8, String(shot.screenFraction));
  assert.ok(shot.device.y + shot.device.h > 2868, "default device bleeds off the bottom");
  const whole = shotLayout(1320, 2868, 1320, 2868, { bleed: "none" });
  assert.ok(whole.device.y + whole.device.h <= 2868);
  assert.equal(markup("Say it. *Logged.* <b>"), 'Say it. <span class="acc">Logged.</span> &lt;b&gt;');
  // The caption is one inline run inside the flex box, so the space before the accent survives.
  assert.match(videoOverlayHtml({ background: "#fff", text: "#000", accent: "#000", muted: "#555", font: "x", weight: 800, fontFace: "" }, videoLayout(886, 1920, 1320, 2868, "auto", "top", true), "Say it. *Logged.*"), /class="abs cap fit"><div>Say it\. <span/);
});

test("scene filter goes CFR before trimming and chains every segment", () => {
  const plan = planScene({ durationMs: 5000, freezes: [{ startMs: 1000, endMs: 3000 }], ramps: [], holds: [], tailHoldMs: 500 });
  const f = sceneFilter(plan, videoLayout(886, 1920, 1320, 2868), 30);
  assert.match(f, /^\[0:v\]fps=30,setpts=PTS-STARTPTS,split=3/);
  assert.match(f, /concat=n=3:v=1:a=0,fps=30,tpad=stop_mode=clone:stop_duration=0\.500/);
  assert.match(f, /overlay=0:0/);
});

test("a still the final check finds is mapped back to its source and squeezed on the next render", () => {
  // The Android photo scene: a shutter ring blinked at 28.63 s and split one motionless screen in two.
  // Planned as two stills, each kept 500 ms: the viewer sees one ~1 s still (the final check fails).
  const freezes = [{ startMs: 26184, endMs: 28628 }, { startMs: 28628, endMs: 33173 }];
  const input = { durationMs: 34000, trim: { startMs: 26000, endMs: 34000 }, freezes, ramps: [], holds: [] };
  const plan = planScene(input);
  const before = outStills(plan, [{ startMs: 26184, endMs: 33173 }]);
  const bad = stillViolations(before, plan.holdsOut, DEFAULT_PLAN_OPTIONS.maxStillMs, 0);
  assert.equal(bad.length, 1, "two halves of one still add up past maxStillMs");
  const src = sourceSpanAt(plan.segments, bad[0].startMs, bad[0].endMs);
  assert.ok(src.startMs <= 26200 && src.endMs >= 33150, JSON.stringify(src));
  const planned = [{ id: "photo", plan, input }];
  assert.deepEqual(repairStills(planned, [{ id: "photo", startMs: 0, outMs: plan.outMs, segments: plan.segments }], bad), ["photo"]);
  const after = outStills(planned[0].plan, [{ startMs: 26184, endMs: 33173 }]);
  assert.equal(stillViolations(after, planned[0].plan.holdsOut, DEFAULT_PLAN_OPTIONS.maxStillMs, 0).length, 0);
  let t = 0;
  let inStill = null;
  for (const seg of planned[0].plan.segments) {
    const d = (seg.toMs - seg.fromMs) / seg.rate;
    if (seg.kind === "still" && seg.fromMs <= 27000 && seg.toMs >= 32000) inStill = { startMs: t + 50, endMs: t + d - 50 };
    t += d;
  }
  assert.ok(inStill, JSON.stringify(planned[0].plan.segments));
  const r2 = [{ id: "photo", startMs: 0, outMs: planned[0].plan.outMs, segments: planned[0].plan.segments }];
  assert.deepEqual(repairStills(planned, r2, [inStill]), [], "a span already covered is not added again");
});

test("touching stills are not merged by the planner: an instant screen change keeps both screens", () => {
  // Receipt still, instant cut, Today still: each screen gets its own stillKeepMs on screen.
  const plan = planScene({ durationMs: 6000, freezes: [{ startMs: 0, endMs: 3000 }, { startMs: 3000, endMs: 6000 }], ramps: [], holds: [] });
  // (Equal-rate neighbours render as one segment; what matters is each screen's time on screen.)
  const outMs = plan.segments.reduce((a, s) => a + (s.toMs - s.fromMs) / s.rate, 0);
  assert.ok(Math.abs(outMs - 2 * DEFAULT_PLAN_OPTIONS.stillKeepMs) < 1, JSON.stringify(plan.segments));
});

test("scene filter gives every segment an exact frame count from the plan's output clock", () => {
  // Many short sped-up segments (an Android tap-heavy scene): the per-segment counts must add up to the
  // plan's own length, or the rendered holds drift away from where the still check expects them.
  const freezes = [];
  for (let t = 500; t < 19000; t += 1100) freezes.push({ startMs: t, endMs: t + 950 });
  const plan = planScene({ durationMs: 20000, freezes, ramps: [], holds: [{ startMs: 19000, endMs: 20000 }] });
  const f = sceneFilter(plan, videoLayout(1080, 1920, 1080, 2400), 30);
  const counts = [...f.matchAll(/trim=end_frame=(\d+)/g)].map((m) => Number(m[1]));
  assert.ok(counts.length > 10);
  const outMs = plan.segments.reduce((a, s) => a + (s.toMs - s.fromMs) / s.rate, 0);
  assert.equal(counts.reduce((a, b) => a + b, 0), Math.round((outMs * 30) / 1000));
  assert.ok(counts.every((c) => c > 0), "a segment shorter than half a frame is dropped, never trimmed to 0");
});

test("schema: a scene needs exactly one source; presets and poster timecode", () => {
  const base = { title: "t", device: { platform: "ios" }, scenes: [{ id: "a", flow: "a.yaml", caption: "Hi" }] };
  assert.ok(StoreProjectSchema.safeParse(base).success);
  assert.ok(!StoreProjectSchema.safeParse({ ...base, scenes: [{ id: "a", flow: "a.yaml", clip: "a.mp4" }] }).success);
  assert.ok(!StoreProjectSchema.safeParse({ ...base, scenes: [{ id: "a b", flow: "a.yaml" }] }).success);
  assert.ok(!StoreProjectSchema.safeParse({ ...base, scenes: [{ id: "a", flow: "a.yaml", ramps: [{ rate: 3 }] }] }).success);
  assert.ok(StoreProjectSchema.safeParse({ ...base, video: { presets: ["app-store-preview", "play-promo-landscape"] } }).success);
  assert.equal(posterTimeCode(0), "00:00:00:00");
  assert.equal(posterTimeCode(5500), "00:00:05:15");
});

test("a still frozen through EOF (the end card) is covered once clamped to the file length", () => {
  const fileMs = 16820;
  const endCard = { startMs: 14820 - 200, endMs: 16820 + 1000 };
  const eof = [{ startMs: 14800, endMs: Number.MAX_SAFE_INTEGER }];
  assert.equal(stillViolations(eof, [endCard], 700).length, 1, "unbounded span is the bug");
  assert.deepEqual(stillViolations(clampSpans(eof, fileMs), [endCard], 700), []);
  // a real dead stretch before the end card still fails
  const dead = clampSpans([{ startMs: 12000, endMs: Number.MAX_SAFE_INTEGER }], fileMs);
  assert.equal(stillViolations(dead, [endCard], 700).length, 1);
});

test("inVideo: false keeps a screenshot-only scene out of the edit", () => {
  const store = StoreProjectSchema.parse({
    title: "t",
    device: { platform: "ios" },
    scenes: [
      { id: "voice", clip: "a.mp4", caption: "Say it." },
      { id: "plan", clip: "b.mp4", inVideo: false, still: "04-plan" },
      { id: "fix", clip: "c.mp4" },
    ],
  });
  assert.deepEqual(videoScenes(store).map((s) => s.id), ["voice", "fix"]);
  const none = StoreProjectSchema.parse({ title: "t", device: { platform: "ios" }, scenes: [{ id: "x", clip: "a.mp4", inVideo: false }] });
  assert.throws(() => videoScenes(none), /at least one scene/);
});

test("the final still check measures only the device region on the canvas", () => {
  // fill: the device overflows the canvas → clipped to the canvas, even sizes
  assert.deepEqual(clipRect({ x: -3, y: -40, w: 893, h: 2000 }, 886, 1920), { x: 0, y: 0, w: 886, h: 1920 });
  // side layout: a small device on a big landscape canvas stays its own rect
  assert.deepEqual(clipRect({ x: 1100, y: 40, w: 461, h: 1001 }, 1920, 1080), { x: 1100, y: 40, w: 460, h: 1000 });
  assert.deepEqual(unionRect(undefined, { x: 1, y: 2, w: 3, h: 4 }), { x: 1, y: 2, w: 3, h: 4 });
  assert.deepEqual(unionRect({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 }), { x: 0, y: 0, w: 15, h: 15 });
});

test("iOS screenSize reads a screenshot FILE (simctl writes a file named '-', never stdout)", async () => {
  const { mkdtempSync, writeFileSync, chmodSync, existsSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const bin = mkdtempSync(join(tmpdir(), "aidemo-fake-xcrun-"));
  // 1320x2868 PNG header (signature + IHDR); the fake xcrun writes it to its last argument.
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(png, 0);
  png.writeUInt32BE(1320, 16);
  png.writeUInt32BE(2868, 20);
  writeFileSync(join(bin, "frame.png"), png);
  writeFileSync(join(bin, "xcrun"), `#!/bin/sh\nfor a; do last="$a"; done\n[ "$last" = "-" ] && exit 3\ncp "${join(bin, "frame.png")}" "$last"\n`);
  chmodSync(join(bin, "xcrun"), 0o755);
  const path = process.env.PATH;
  const cwd = process.cwd();
  process.env.PATH = `${bin}:${path}`;
  try {
    process.chdir(bin);
    const size = await new IosSimulator("SIM", "iPhone", false).screenSize();
    assert.deepEqual(size, { width: 1320, height: 2868 });
    assert.equal(existsSync(join(bin, "-")), false);
  } finally {
    process.chdir(cwd);
    process.env.PATH = path;
    rmSync(bin, { recursive: true, force: true });
  }
});

test("trim.endAfter ends the clip after the last matching step, so the cut survives a re-record", () => {
  const marks = [
    { command: "tapOn", label: "read", startMs: 1000, endMs: 1400 },
    { command: "waitForAnimationToEnd", label: "card", startMs: 3000, endMs: 3600 },
    { command: "tapOn", startMs: 3700, endMs: 3900 },
  ];
  const fallback = defaultTrim(9000, marks);
  const scene = (trim) => StoreProjectSchema.parse({ title: "t", device: { platform: "ios" }, scenes: [{ id: "s", flow: "f.yaml", trim }] }).scenes[0];
  assert.deepEqual(resolveTrim(scene(undefined), marks, 9000, fallback), fallback);
  // endAfter keeps the default lead-in and ends 700 ms after "card", whatever the recording's length
  assert.deepEqual(resolveTrim(scene({ endAfter: { label: "card", afterMs: 700 } }), marks, 9000, fallback), {
    startMs: fallback.startMs,
    endMs: 4300,
  });
  assert.equal(resolveTrim(scene({ endAfter: { label: "card", afterMs: 4000 } }), marks, 6000, fallback).endMs, 6000);
  // legacy raw-ms trims keep their meaning
  assert.deepEqual(resolveTrim(scene({ endMs: 5000 }), marks, 9000, fallback), { startMs: 0, endMs: 5000 });
  assert.deepEqual(resolveTrim(scene({ startMs: 800 }), marks, 9000, fallback), { startMs: 800, endMs: 9000 });
  assert.throws(() => resolveTrim(scene({ endAfter: { label: "nope" } }), marks, 9000, fallback), /matches no recorded Maestro command/);
  assert.throws(() => scene({ endMs: 1, endAfter: { label: "card" } }), /not both/);
  assert.throws(() => scene({ endAfter: { afterMs: 5 } }), /needs `label` or `command`/);
});

test("video.minSec/maxSec narrow the store's window for fitting and validation", () => {
  const preview = STORE_VIDEO_PRESETS["app-store-preview"];
  assert.deepEqual(durationWindow(preview, { minSec: 15, maxSec: 20 }), { minSec: 15, maxSec: 20 });
  // the store's own limits always win when they are stricter
  assert.deepEqual(durationWindow(preview, { minSec: 5, maxSec: 45 }), { minSec: preview.minSec, maxSec: preview.maxSec });
  assert.deepEqual(durationWindow(preview), { minSec: preview.minSec, maxSec: preview.maxSec });
  assert.throws(() => durationWindow(preview, { minSec: 25, maxSec: 20 }), /window is empty/);
  // a 21.2 s edit is fine for the store but sped into a 20 s project window
  const plan = planScene({ durationMs: 19200, freezes: [], ramps: [], holds: [{ startMs: 0, endMs: 3000 }] });
  const w = durationWindow(preview, { maxSec: 20 });
  assert.equal(fitPlans([plan], 2000, { maxMs: preview.maxSec * 1000 }, "speed").speedFactor, 1);
  const fit = fitPlans([plan], 2000, { maxMs: w.maxSec * 1000 }, "speed");
  assert.ok(fit.speedFactor > 1 && fit.totalMs <= 20000, `${fit.totalMs}`);
  assert.ok(StoreProjectSchema.parse({ title: "t", device: { platform: "ios" }, scenes: [{ id: "s", flow: "f" }], video: { minSec: 15, maxSec: 20 } }).video.maxSec === 20);
});

test("fromScene picks a frame by recorded step (survives a re-record) or by raw atMs", () => {
  const marks = [
    { command: "waitForAnimationToEnd", label: "card", startMs: 9379, endMs: 11160 },
    { command: "tapOn", startMs: 11161, endMs: 13512 },
  ];
  assert.equal(frameTime({ atMs: 4200 }, marks, "barcode"), 4200);
  assert.equal(frameTime({ label: "card" }, marks, "barcode"), 11160);
  assert.equal(frameTime({ label: "card", afterMs: 300 }, marks, "barcode"), 11460);
  assert.equal(frameTime({ command: "tapOn", afterMs: 5000 }, marks, "barcode", 15000), 15000 - 34, "clamped inside the clip");
  assert.throws(() => frameTime({ label: "nope" }, marks, "barcode"), /matches no recorded Maestro command/);
  const shot = (fromScene) =>
    StoreProjectSchema.safeParse({
      title: "t",
      device: { platform: "ios" },
      scenes: [{ id: "barcode", flow: "b.yaml" }],
      screenshots: { shots: [{ id: "scan", headline: "Scan it", fromScene }] },
    }).success;
  assert.ok(shot({ scene: "barcode", atMs: 1 }));
  assert.ok(shot({ scene: "barcode", label: "card", afterMs: 300 }));
  assert.ok(!shot({ scene: "barcode" }), "needs a time or a step");
  assert.ok(!shot({ scene: "barcode", atMs: 1, label: "card" }), "not both");
});

test("native-record flags clips where nothing happens (#99)", () => {
  const marks = [{ command: "tapOn", startMs: 2000, endMs: 2500 }, { command: "assertVisible", startMs: 2500, endMs: 6000 }];
  // Moving for a second inside the flow; stills outside it don't count.
  assert.equal(quietClipReason(7000, marks, [{ startMs: 0, endMs: 2000 }, { startMs: 3000, endMs: 7000 }]), null);
  assert.match(quietClipReason(7000, marks, [{ startMs: 0, endMs: 7000 }]), /almost nothing moves/);
  assert.match(quietClipReason(7000, [{ command: "tapOn", startMs: 2000, endMs: 2070 }], []), /last only 0\.07 s/);
  assert.equal(quietClipReason(4000, [], []), null);
});
