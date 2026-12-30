# Authoring demos with aidemo — the canonical guide

This is the engine-versioned authoring guide for **any** agent or human
producing a demo video with aidemo. It is served by the engine itself, so it
always matches the engine that will render:

- **MCP** (preferred for agents): call the `get_authoring_guide` tool on the
  `aidemo` MCP server — it returns this document (pass `topic` — `core`,
  `schema`, `attention`, `polish`, `chatgpt-apps`, `store`, `debug`… — for one slice).
- **CLI**: `aidemo guide` prints it (`--topic core` / `--list` for a slice).

You are the **demo director**: turn a feature + loose directions into a
polished 30–60s narrated, captioned browser-demo MP4. You author the
**storyboard** (script + per-scene voice/music plan + declarative browser
action-spec); the engine does the mechanical steps deterministically.

**Native apps and store media** (iOS Simulator / Android emulator capture
driven by Maestro, App Store App Previews, Google Play promo videos, store
screenshot sets) have their own pipeline and project file — see
"Native capture & store media" (`--topic store`).

## Interfaces: MCP tools ↔ CLI commands

Every operation exists on both surfaces. Agents should prefer the MCP server
(structured results, job tracking); the CLI is the human/CI surface. `aidemo
<cmd>` means `node bin/aidemo.mjs <cmd>` inside the engine repo, or
`npx -y github:tandryukha/aidemo#stable <cmd>` anywhere else.

| Operation | MCP tool | CLI |
|---|---|---|
| Read this guide | `get_authoring_guide` | `aidemo guide` |
| Storyboard JSON Schema | `get_storyboard_schema` | — (see below) |
| Validate a storyboard | `validate_storyboard` | `aidemo validate <dir>` (or `--file <path>`; `--json`) |
| Lint / pacing forecast (no browser) | `lint_storyboard` | `aidemo lint <dir>` (`--file`, `--lang`, `--json`, `--strict`) |
| Scaffold a demo | `init_demo` (`fromUrl` drafts from a live page) | `aidemo init <name> [--from-url <url>]` |
| Draft from a Playwright trace / test | `import_trace` | `aidemo import-trace <trace.zip \| spec.ts> --name <name>` |
| Environment check | `doctor` | `aidemo doctor` |
| Discover selectors on a page | `inspect` (job) | `aidemo inspect <url> [--dir <dir>] [--frame name=sel] [--storage-state <f>] [--cookie k=v] [--no-setup]` |
| Dry-run the flow | `probe` (job) | `aidemo probe <dir>` |
| Full pipeline | `render` (job) | `aidemo render <dir>` (`--strict` fails the run on compose warnings) |
| One stage | `voice` / `record` / `captions` / `compose` (jobs) | `aidemo voice\|record\|captions\|compose <dir>` |
| README GIF | `gif` (job) | `aidemo gif <dir>` |
| Named stills (screenshot mode) | `stills` (job) | `aidemo stills <dir>` |
| Frames for review | `frames` (job) | `aidemo frames <dir> [--every 3] [--source raw\|take] [--sheet] [--columns 5]` |
| Post-render QA report | `qa` (job) | `aidemo qa <dir> [--lang] [--json] [--strict]` |
| Walkthrough export (HTML + Markdown + frames + captions) | `walkthrough` (job) | `aidemo walkthrough <dir> [--lang] [--width]` |
| Job progress / result | `job_status`, `job_list`, `job_cancel` | (CLI runs block in the foreground) |

**The job model (MCP).** Pipeline operations touch TTS/STT, a real Chrome, or
ffmpeg and can run for minutes — so their tools return `{jobId, demoDir,
logFile}` **immediately**. Poll `job_status {jobId}` for stage, per-scene
progress, a log tail, and the final `result` or `error`. On failure, `error`
carries `failureArtifacts` (screenshot + frame-dump paths), the log file, and
`salvaged` when a partial take was kept. One long job runs at a time — a
second submission is rejected with the running job's id (poll or cancel it).
Job ids live in server memory: after a reconnect, look in `<demoDir>/logs/`
instead.

**Always pass absolute demo directories** to MCP tools — the server's working
directory is not necessarily your repo (Codex registers servers globally).

**Validate early.** Run `validate_storyboard` (CLI: `aidemo validate <dir>`,
non-zero exit on issues) after every storyboard edit — cheap, structured
errors — instead of discovering schema issues inside a render job.

**Inspect before you write a target.** `inspect {dir, url}` (CLI: `aidemo
inspect <url> --dir <dir>`) opens the page in the recording profile (so a
logged-in app shows its real UI), waits for it to settle, and returns every
visible interactive element — role, name, whether it's in the viewport — with
a ranked list of selectors that are **unique on that page right now**
(`[data-testid=…]` → `#id` → `[aria-label=…]` → `button:has-text("…")` →
`input[name=…]`/`[placeholder=…]` → `tag.class` → a short structural path),
plus the headings and any iframes (for the `frames` block; pass `frames` to
scan inside them). Use it instead of reading source or guessing: copy the
first selector of the element you mean. It writes `logs/inspect-<ts>.json`
and a screenshot next to it. Elements below the fold are listed too (marked
`↓` on the CLI); a `scrollTo` on them works as usual.
The result includes `target.status` (`available` or `blocked`). Common
security-verification and login pages return `blocked` with a reason: their
selectors describe the interstitial, not the requested product. Inspection
still writes its JSON and screenshot for diagnosis; `init --from-url` stops
instead of drafting scenes from a blocked page. Open the page with an
authenticated profile or use supported setup seeding, then inspect again.

`inspect` runs the storyboard's **`setup`** block by default — preflight hook,
`storageState`, cookies — so a gated app scans as the logged-in user instead of
returning the login screen's selectors; it also picks up the storyboard's
`video` size (so "in viewport" means what the take will see) and its `frames`
map. Pass `--storage-state <file>` / `--cookie "k=v;domain=host"` for a one-off
seed without touching the storyboard, or `--no-setup` to scan signed-out.

**Lint before you spend a take.** `lint_storyboard` (CLI: `aidemo lint <dir>`)
is a browser-free preflight that predicts what compose will do to each scene:
it estimates the action time from the ops (a `type` at human speed, a scroll's
easing, a `pause`, a `goto`) and compares it with the narration's word count at
the language's speaking rate. A scene whose actions finish long before the
voice does will be **held on a frozen frame** (`[scene-freeze]`, with the
predicted hold %); one whose actions run far past the voice will be **sped up
to the x1.6 ceiling and cut** (`[overrun-cut]`). It also flags the classic
selector/wait pitfalls (`type`+`Enter` with no wait behind it, `:text-is` on a
nested label, `focus` with no `zoom` block, an anchored `waitForChange` regex,
a scene that opens with a navigation click, `music.cue` no-ops). `validate`
prints the same findings; probe/record/render run it automatically (non-fatal)
so the forecast is in the log next to the take. The same numbers come back
**measured** in `output/report.json` after compose (see "Verify").

## Pipeline (what the engine does)

`storyboard.json` → **voice** (TTS per scene) → **record** (drives Chrome,
injected animated cursor, video + timeline) → **captions** (Whisper word
timing) → **compose** (trim idle "thinking" spans, sync each scene's video to
its narration length, overlay captions, mux audio) → `output/final-demo.mp4`,
with `final-demo.srt`/`.vtt` captions beside it, timed to the video.

No LLM runs during capture — the recording is a deterministic replay of your
fixed action-spec. Voice and captions call an OpenAI-compatible endpoint
(`OPENAI_API_KEY`, or `OPENAI_BASE_URL` pointing at a local server such as
speaches — then no key is needed); probe/record/compose never touch the
network.

## Steps

1. **Clarify the brief** (only if genuinely ambiguous): target flow/URL, the
   one thing to prove, audience, tone, length, CTA. Otherwise infer sensible
   defaults.
2. **Scaffold**: `init_demo` / `aidemo init <name>` → creates `demos/<name>/`
   with a starter `generated/storyboard.json`. When you already know the URL,
   pass `fromUrl` (`--from-url`): the engine inspects the page first and the
   draft uses its **real** headings as scenes and its **real** unique selectors
   as beats (search box → `type`, first CTA → a `hover` you turn into the
   click), with everything else it saw in `_candidates` and `input/brief.md`.
   Repeated heading text gets an explicit `nth=`, and a page with no headings
   at all (a single-page app that paints its own layout) drafts scroll beats
   instead, so the skeleton still shows how long the page is. No LLM runs — you
   still write the narration and choose the flow; you just never start from
   `#search` placeholders.
3. **Confirm selectors for a new/changed flow.** Don't guess. The cheapest way
   is a **probe** — a record-only dry run (narration optional) that drives the
   real flow in ~90 s without spending TTS or a full take, so you can verify
   selectors, iframe descent, and cart continuity live. Map each iframe once in
   `storyboard.frames`. A probe that hits a bad selector leaves a screenshot +
   frame dump in `logs/` (surfaced as `failureArtifacts` in `job_status`).
4. **Write the storyboard** (schema + principles below), then
   `validate_storyboard` and `lint_storyboard` — fix every `[scene-freeze]` /
   `[overrun-cut]` the lint predicts *before* paying for voice: add on-screen
   beats (hover, scroll, focus, a `pause`) to a scene that is all narration, or
   trim the narration of a scene that is all action.
5. **Render**: run the `render` job (headed for real ChatGPT: keep
   `headless: false` / drop `--headless`). Then inspect `output/final-demo.mp4`
   — extract a few frames with ffmpeg and look at them.
   CLI note: **don't** pipe `aidemo record … | tee log` — the exit code becomes
   tee's (0), masking a failed take. The engine already tees itself to
   `logs/<command>.log`.
6. **Iterate cheaply**: change one scene's narration and re-run `voice` then
   `compose` — voice **skips unchanged scenes** (hashes narration + voice
   plan), so only the edited scene is re-voiced and an approved take is
   preserved (`force` re-voices all; `scene <id>` targets one). Re-record only
   if the browser flow changed — and then only from the first changed scene
   (`record --from-scene <id>` / `fromScene`): earlier scenes keep their take.

## Demo-director principles (make it feel human-made)

- **Hook in the first ~3 seconds.** Open on the value, not a login screen.
- **One idea per scene.** 4–6 scenes for a 45s demo.
- **Narration ≈ 2.5 words/sec.** A 6s scene ≈ 15 words. Keep it tight and
  spoken, not written ("here's the thing" > "the following functionality").
  That figure is English-centric: non-English OpenAI TTS voices can read
  30-40% slower — plan at ≈1.8-2.0 words/sec for morphology-rich languages
  (Estonian, Finnish, German, …), or voice one scene first (`aidemo voice
  <dir> --scene <id>`) to measure the actual pace before writing the rest. If
  the storyboard declares `targetLengthSeconds`, `voice` compares the real
  narration length against it and warns with a per-scene words/sec table when
  it's over budget.
  Chinese and Japanese have no spaces between words, so `lint` and `voice`
  count two Han/kana characters as one word (English labels inside the prose
  still count one each): plan at ≈4-5 characters/sec for Mandarin.
- **Match narration to the action.** The engine time-stretches each scene's
  video to its narration and freeze-holds a static page for any remainder — so
  a scene that's mostly a pause should have shorter narration, and a busy scene
  more.
- **Pre-navigate: put nav clicks at the END of the prior scene.** In a
  screen-tour where each scene starts with a navigation click, the destination
  appears 2–3 s late (the cursor glides across the *old* screen before the
  click lands), desyncing narration from visuals — the narration for screen N
  plays over screen N−1. Instead, end each scene with the click that opens the
  *next* scene's screen: every scene then opens already on the screen its
  narration describes.
- **End on a clear CTA.**
- **Voice plan per scene**: pick `voiceId` (marin/alloy/verse/… on the default
  OpenAI TTS; an ElevenLabs voice id if the engine runs with
  `AIDEMO_TTS_PROVIDER=elevenlabs`; a Kokoro voice id — af_heart, am_adam, … —
  if it runs with `AIDEMO_TTS_PROVIDER=local`; both non-default providers
  ignore `instructions`) and `instructions` to steer tone/emotion/pace. Keep it
  consistent across scenes. **`voice.pronounce`** (`{"aidemo":"A.I. demo",
  "SQL":"sequel"}`, whole-word, case-sensitive, storyboard-level or per
  scene) rewrites only what the TTS *hears* — the narration text, and so the
  captions, keep the written form. Use it for product names, acronyms, and
  version strings the voice mangles.

## Storyboard schema (quick reference)

The precise contract is the JSON Schema from `get_storyboard_schema`
(generated from the engine's own zod schema, `src/types.ts`).

Top level: `title`, `language?`, `knownTerms?`, `targetLengthSeconds?`,
`video{width,height,deviceScaleFactor?}` (default 1280x720; see *Capture
resolution*), `frames{ name: iframeSelector }`,
`voice{voiceId,instructions,speed,pronounce?}` (default, scenes may override), `music?`,
`zoom?`, `intro?`, `outro?`, `transition?`, `hold?`, `output?`, `setup?`,
`attention?`, `keystrokes?`, `captions?`, `redact?`, `hide?`, `frame?`,
`brand?`, `scenes[]`.

`setup?` prepares the take before the first action — for cookie-gated or
fixture-rotating sites, so you never hand-write a Playwright seed script:
- `storageState`: path (relative to the demo dir) to a Playwright storageState
  JSON (`{cookies:[…], origins:[{origin, localStorage:[{name,value}]}]}`, e.g.
  saved by `context.storageState({path})`). Its cookies are added to the
  profile and each origin's localStorage entries set before the storyboard
  runs. CLI/MCP: `--storage-state <file>` / `storageState`.
- `cookies: [{name, value, domain, path?, secure?, httpOnly?, sameSite?,
  expires?}]` — add cookies directly. CLI: `--cookie "name=value;domain=host"`
  (repeatable, DevTools-style attributes; MCP: `cookies`).
- `preflight`: a shell command run from the demo dir before **every** take
  (record/probe/render), after the profile is resolved and before Chrome
  launches — "resolved" means the path is computed (and already wiped when
  `--fresh`), with no browser holding it, so the hook may safely delete,
  re-create and seed that directory — re-seed a fixture, or patch this storyboard for whichever variant
  the app serves today (the storyboard is **re-read after the hook**). Env:
  `AIDEMO_DEMO_DIR`, `AIDEMO_STORYBOARD`, `AIDEMO_PROFILE`. Non-zero exit
  aborts the take with the hook's output.
- `expectState: true` — the profile is seeded on purpose; silence the
  carried-over-state warning (implied by `storageState`/`cookies`; CLI/MCP:
  `--profile-seeded` / `profileSeeded`).
Seeding composes with `--fresh`: the wipe happens first, then the seeds go in
— a clean identity that still carries exactly the cookie the gate needs.

`language?` is a BCP-47/ISO-639-1 code (e.g. `"et"`) describing what language
the base `narration` is already written in — set it for a monolingual
non-English demo (no `narrations` translations at all). It's metadata, not a
render switch: it only feeds the `captions` STT language hint (see below).
Distinct from `--lang`, which *selects* a scene's `narrations[code]`
translation (Multi-language renders, below).

`knownTerms?: string[]` is a glossary of product names, brands and jargon
Whisper reliably mis-hears (`["fitness.ee", "aidemo", "MaxFit"]`). They are
sent at the *front* of the STT prompt — Whisper only biases on roughly its
first 224 tokens, so a term buried in a long script never reaches it. Cheaper
than `captions --offline`, which fixes spelling but gives up real word timing.
A multi-word term is also kept on one caption cue — a break never falls
between "Messaging" and "API". Chinese/Japanese captions (offline or STT)
are split into dictionary words, break at 。，、 like English breaks at
punctuation, and are joined without spaces between Han/kana characters.

Cinematic keys (all opt-in; omit for the plain look):
- `zoom: {scale?=1.55, easeMs?=600, holdMs?=1700}` — **auto-zoom on focus**:
  every click/typed prompt zooms in on the interaction point at compose time,
  holds, eases out; near-consecutive focus points pan instead of bouncing.
  Set `"zoom": false` on a scene to opt just that scene out. On narrow
  (mobile) viewports `scale` is capped so a zoom always leaves ≥360 logical px
  of the page in frame — a desktop-tuned 1.35x otherwise crops a 430px take's
  headline off the edge. Compose logs the cap when it applies.
- `intro` / `outro: {title, subtitle?, durationMs?=2600, background?, accent?,
  fadeMs?=350}` — typographic title cards; narration/captions shift
  automatically and music runs under the cards.
- `music: {track, gainDb?=-14, ducking?="sidechain", fadeOutMs?=1800, ...}` —
  the bed ducks under narration via a sidechain compressor and swells back in
  pauses (`"ducking": "constant"` + `duckToDb` = legacy fixed bed). No bed
  ships with the repo (license provenance matters); generate a **license-free**
  one with `aidemo music assets/music.wav` and point `track` at it. Per-scene
  `music.cue` is informational only — it's ignored (the bed plays
  continuously), and setting one logs a warning at load. **Adding music
  auto-normalizes the master** to ~−16 LUFS / −1.5 dBTP (a final `loudnorm`
  pass) so it isn't quiet next to other clips — tune or disable it with
  `output.loudness` (see below).
- `transition: {type:"crossfade", durationMs?=400}` — **cross-dissolve every
  scene boundary** instead of hard-cutting (see below).
- `hold: {mode?="freeze"|"drift", driftScale?=1.06, backoffMs?=0,
  minDriftMs?=2000, driftInFrame?=false}` — what a
  scene shows while the narration outlasts its actions: a frozen frame
  (default) or a **slow Ken-Burns drift** so it never reads as a stall (see
  below).
- `output: {width?, height?, fit?, background?, loudness?, trimLeadingBlank?,
  blankOpenCapMs?}` — **render
  at a different size/aspect** (`width`+`height`, set together) and/or **set the
  master loudness** (`loudness`), e.g. a vertical social clip (see below).
- `motionBlur: {frames?=3}` — **subtle motion blur** on fast motion (cursor,
  scroll, zoom pan); static UI stays sharp (see below).
- `cursor: {hidden?, hideScenes?, scale?, style?, color?, outline?,
  outlineWidth?, halo?}` — **compose-time cursor control**: hide, resize,
  restyle (`"arrow"` | `"dot"`) or re-contrast the cursor post-hoc instead of
  baking it (see below).
- `attention: {color?, clicks?, cursorClear?}` — accent color for
  highlight/spotlight/callout overlays; `clicks:true` draws a click ring
  wherever a click lands (needs the `cursor` block); `cursorClear:true` parks
  the cursor off the element an attention beat is about, so the pointer never
  sits on top of the thing you just highlighted. See *Attention*.
- `keystrokes: true` — show a keystroke chip ("⌘ K", "Enter") on every `press`
  (per-action `keystrokes` overrides). See *Attention*.
- `captions: {position?="bottom"|"top", style?="pill"|"bar"|"none", font?,
  size?, color?, background?, maxWords?, maxCueMs?, minCueMs?, maxLines?,
  maxCharsPerLine?, track?=false}` — caption strip placement and look; scenes
  may override `position` with their own `captions`. Compose also auto-flips a
  cue to the top while an overlay occupies the bottom band. `track: true`
  (top level only) also embeds the captions as a soft subtitle track. See
  *Attention* and *Produced look*.
- `redact: [{selector, frame?, blur?}]` — **blur regions at compose time**
  (prices, emails, tokens); scenes may add their own `redact`. See *Attention*.
- `hide: [selector, …]` — hide elements at **record** time (teasers, cookie
  bars, ad slots); scenes may add their own `hide`. See *Attention*.
- `frame: {padding?, background?, radius?, shadow?, chrome?="none"|"browser"|"mac",
  safeTop?, title?, url?}` (`url: "auto"` tracks the page per scene) — pad the video onto a styled canvas with a rounded,
  shadowed window and optional browser chrome. See *Produced look*.
- `brand: {logo?, accent?, font?, watermark?}` — brand kit: accent for cards /
  frame tint / attention overlays, font for cards + captions + callouts +
  chrome, logo on cards and as a watermark. See *Produced look*.
- `autoIdle: true | {enabled?, minMs?=1500, noise?=0.003}` — **trim dead air
  compose was never told about**: it scans the take for spans where nothing on
  screen moves and caps them like an annotated wait, so a slow XHR or a long
  `pause` stops inflating the scene. Opt-in; per-scene `autoIdle` overrides it
  (`false` protects a scene that is deliberately still). Detected spans show up
  as `autoIdleMs` per scene in `output/report.json`. Annotating the wait
  (`waitForChange {idle:true}`, `waitForWidget`) is still better — it says WHY
  the pause exists and lint can forecast it; `autoIdle` is the safety net for
  waits you can't annotate. It only ever caps still footage, so a scene that is
  deliberately motionless (a held product shot) wants `autoIdle: false`.
- `output: {preset?, chapters?, poster?, walkthrough?, width?, height?, fit?,
  loudness?}` — presets `youtube|short|readme-gif|x`, MP4 chapter markers
  from scene `title`s, `output/poster.png`, the walkthrough bundle. See
  *Produced look* and *Transitions*.

Each scene: `id`, `title?` (chapter name), `narration`, `voice?`, `music?`,
`zoom?` (false to disable), `autoIdle?` (overrides the top-level setting),
`transition?` (`false` hard-cuts *into* this scene, or an object overriding the
top-level crossfade for that one boundary), `captions?`, `redact?`, `hide?`,
`actions[]`.
Narration may carry `{{@name}}` anchor markers (see *Narration-anchored
beats*); the engine strips them at load and keeps the word index on the
scene as `anchors` (don't author that field).

## Transitions, output sizing & loudness

Opt-in, compose-time polish keys. All are pure post-processing — they never
touch the recording, so tuning them is always a recompose, never a re-record.
Omit them and compose behaves exactly as before (hard-cut scenes, recording-size
output, no loudness pass on a narration-only render).

**`transition: {type:"crossfade", durationMs?=400}`** — cross-dissolves the video
across every scene boundary. Narration is a single continuous track and stays
authoritative: the crossfade steals its overlap from each scene's own frozen
tail frames (a hold beyond the scene's end), so the timeline does **not** shrink.
The final video's total duration, frame count, and per-scene narration alignment
are identical to the hard-cut version — only the cuts become dissolves. Cost: the
scene join is re-encoded (the default hard-cut path is a lossless stream-copy
concat). Needs ≥2 scenes; a shorter `durationMs` (250–400) reads as a snappy
dissolve, longer (600+) as a slow cinematic fade.

A dissolve across a **navigation** ghosts — two unrelated pages bleed through
each other — so compose hard-cuts any boundary where the next scene opens on a
load or either side is a `goto`/`back`. Override per boundary with a scene's
own `transition`: `"transition": false` on a scene forces a hard cut into it,
and `"transition": {"durationMs": 700}` overrides the top-level timing for that
one join. The compose log names every auto-cut boundary.

**`hold: {mode?, driftScale?, backoffMs?}`** — controls the **hold** compose
adds when a scene's narration runs longer than its (already x1.6-slowed)
recording. By default the last frame is frozen for the remainder
(`mode:"freeze"`, byte-identical to earlier versions). `mode:"drift"` replaces
the freeze with a slow, eased push-in on that frame (`driftScale`, 1–1.5,
default 1.06 ≈ 6% over the hold) — motion that reads as intentional rather
than a stalled screen. `backoffMs` (0–2000) takes the held frame from that
many ms *before* the scene's end instead of the very last frame, so a hold
never lands on a half-drawn transition, a spinner, or a white flash at the
tail of a navigation. A drift that is too short reads as a jitter rather than a
move, so drifts below `minDriftMs` (default 2000) fall back to a freeze; so
does a drift inside a `frame` block, where the static window chrome makes the
push-in obviously fake — set `driftInFrame: true` if you want it anyway. Compose
logs each fallback (`drift hold → freeze`). Only scenes that actually hold are affected; a scene
whose actions fill the narration is untouched, and a scene with no hold is
byte-identical. The compose log and `output/report.json` list every scene's
hold length and percentage; the lint predicts them before the take.

**`output: {width, height, fit?, background?}`** — reframes the finished video
(cards and captions already baked in) to a target size, applied as the last
step. `fit` defaults to `"contain"`, and a `preset`'s `fit` applies only when
you don't set one — so `{"preset": "youtube", "fit": "cover"}` exports
edge-to-edge with no letterbox bars. `fit`:
- `"contain"` (default) — scale to fit inside `width×height` and pad the
  remainder with `background` (ffmpeg color syntax, e.g. `black`, `0x1a1a1a`;
  default black). Letterbox/pillarbox bars, nothing cropped.
- `"cover"` — scale to fill and center-crop the overflow. No bars, but edges are
  lost.

This seeds the **social-clips lane**: a vertical `{width:1080, height:1920}` (or
`720×1280`) clip from a landscape 1280×720 take. Use even width/height (yuv420p).
Only core scale/pad/crop filters are used, so it stays portable across ffmpeg
builds. `width` and `height` are set together (or both omitted) — an `output`
block may carry only `loudness`.

**`output: {loudness?}`** — master loudness normalization (a final `loudnorm`
pass, portable core filter). This exists because **mixing a music bed drops the
master to ~−29 LUFS** — far below streaming norms (YouTube/podcast sit around
−14…−16 LUFS), so the video sounds quiet next to anything else. The fix runs
automatically:
- **With a `music` block:** the master is normalized to **−16 LUFS integrated /
  −1.5 dBTP** by default (LRA 11). No `output` block needed.
- **Narration only (no music):** no loudness pass runs — that path is
  byte-for-byte unchanged.

Override or disable via `loudness`:
- `"loudness": false` — disable the pass entirely (even with music).
- `"loudness": {integrated?=-16, truePeak?=-1.5, lra?=11}` — override any target
  (partial objects fill from the defaults). Setting an object also **forces the
  pass on for a narration-only render** (e.g. to hit a specific delivery target).

Targets are the ffmpeg `loudnorm` `I` (LUFS), `TP` (dBTP), and `LRA` (LU). The
pass runs last over the muxed audio and pins the rate back to 44.1 kHz.

## Narration-anchored beats (`{{@name}}` + `anchor`)

By default compose stretches a whole scene by one factor so its take fills
the narration. That keeps things in sync on average, but the click you care
about still lands wherever the recording put it — often a second before or
after the word that describes it. Anchors pin a beat to a word:

```json
{
  "id": "s3",
  "narration": "Add the one you want, and it {{@drop}}drops straight into your basket.",
  "actions": [
    { "op": "pause", "ms": 1200 },
    { "op": "click", "target": { "selector": "[data-testid=add-to-cart]" }, "anchor": "drop" }
  ]
}
```

- Write `{{@name}}` immediately before the word the beat should land on
  (`[\w.-]+` names; the marker is stripped before TTS, captions and lint, so
  the narration reads and sounds unchanged). Put `anchor: "name"` on the
  action — a click, type, press, scrollTo, hover, or an attention beat. The
  moment used is the click/press itself (the focus event), not the cursor
  glide before it.
- Compose then retimes the scene **piecewise**: each stretch between anchors
  gets its own factor so the action plays exactly as the word is spoken, and
  the remainder of the scene fills the narration as before. Every piece stays
  within the usual x0.5–x1.6 limits — if the beat still can't be reached, the
  render succeeds and reports **`anchor-unreachable`** with the miss in ms
  (`report.json` → scene `anchors[]`: `targetMs`, `landedMs`, `offMs`). The
  fix is authoring: give the action more lead-in (a `pause` before it) when
  it lands early, or trim what happens before it (mark waits idle, move the
  marker later) when it lands late.
- Several anchors per scene are fine (`{{@add}} … {{@checkout}}`); they must
  be in the same order as their actions. One marker per action; lint flags a
  marker without an action (`anchor-unused`), an action without a marker
  (`anchor-missing`) and a name reused on two actions (`anchor-duplicate`).
- Scenes without anchors are untouched (the single-piece path is the exact
  pre-anchor arithmetic), so adding one anchor never shifts another scene.
- Multi-language: put markers in each `narrations[lang]` string too; the
  engine keeps a per-language word index, so the beat lands on the translated
  word.
- With STT captions the word time comes from the transcript (matched to the
  script by normalized token, falling back to the proportional position); with
  script-timed captions it comes from the same length-weighted model the
  captions use. Re-run `captions` after changing a narration so the anchor
  reads fresh timings.

## Attention: highlight, spotlight, callout, keystrokes, redact, hide

The attention layer is how a demo says *look here* without a voice-over
"as you can see". Everything except `hide` is **compose-time**: the player
measures the element's box during the take and logs a timeline marker; compose
rasterizes the mark (headless-Chrome PNG, baseline `overlay`) and draws it
**under the cursor and before the zoom**, so it rides the camera like page
content. Restyle, retime or remove a mark → recompose, never re-record. Every
key is opt-in; a storyboard without them renders exactly as before.

**Beats (actions):**
- `{op:"highlight", target, holdMs?=1600, style?}` — an outline around the
  element. `style: {color?, thickness?=3, padding?=6, shape?="box"|"ring"}`.
- `{op:"spotlight", target, holdMs?=1600, dimTo?=0.55, padding?=10, style?}` —
  dims the whole frame except the element (with a thin accent edge).
- `{op:"callout", target, text, placement?="auto"|"top"|"bottom"|"left"|"right",
  holdMs?=2000, style?}` — a short label (≤80 chars) pinned to the element
  with an arrow. `auto` picks below, then above, then right.

Each beat **dwells** at record time for `min(holdMs, 800)` ms so the eye
registers it before the next action; the overlay itself stays for `holdMs` of
*content* time (clipped to the scene). Pair a beat with the narration that
names the thing: `highlight` the field right before you `type` into it,
`spotlight` the result the narration explains, `callout` the one number that
matters. Don't stack more than one beat per sentence.

**Keystroke chips.** `keystrokes: true` (top level) or `keystrokes: true` on a
`press` shows a chip bottom-right ("⌘ K", "Enter", "Esc", "⇧ Tab") for ~0.9 s
after the key goes down. Shortcuts-driven products (command palettes, editors)
read far better with it; typing (`type`) never shows chips — the text on
screen is the feedback.

**Click rings.** `attention: {clicks: true}` with a `cursor` block draws a
three-step ring where every click lands (the compose-time twin of the baked
cursor's ripple). `attention.color` sets the accent for rings and beats
(default `#ff5a5f`).

**Cursor style.** `cursor: {style:"dot", color?, scale?}` draws a soft dot
instead of the arrow — the screen-recorder look; the dot is centered on the
recorded point, the arrow's tip is.

**Captions placement.** `captions: {position:"top"}` (top level or per scene)
moves the strip to the top edge. Without a per-scene override, compose
**auto-flips** any cue whose window overlaps a highlight/spotlight/callout
box or a keystroke chip sitting in the bottom band, so a mark and a caption
never collide (`report.json` → `attention.captionsFlipped`).

**Cursor gets out of the way.** `attention: {cursorClear: true}` moves the
pointer off the element a highlight/spotlight/callout is about (to the nearest
free side, at record time) before the mark is drawn — otherwise the cursor
often sits exactly on the thing you just asked the viewer to look at. Pair it
with `hover {anchor:"edge"}` when you want a specific side.

**Late layout.** Attention rects are measured after the element's box has been
*stable* for a beat (bounded wait), and re-measured after the dwell: if the
target moved more than ~24px in the meantime (a font swap, a lazy image, an
async row) the take uses the settled position and records a warning on that
action in `timeline.json` (also printed by record). A target that scrolled out
of view warns too, instead of silently marking empty screen.

**Redact (compose-time blur).** `redact: [{selector, frame?, blur?=14}]` at
the top level and/or per scene. After every action the player re-measures
each selector (all matches, up to 8) and logs a span per box; compose crops,
blurs and overlays each span back — prices, emails, API keys, customer names
never ship, and the blur strength is a recompose. Boxes that move (scrolls,
re-layouts) start a new span at the next action; a region that moves *during*
a scroll is blurred at its post-scroll position, so put the scroll before the
data appears or blur a container rather than a cell.

**Hide (record-time).** `hide: ["footer", ".promo-banner"]` at the top level
(injected before any page script, survives navigations) and/or per scene
(applied at scene start, removed at scene end) sets `visibility:hidden` on
the matches — for teasers, chat widgets, cookie bars, and ad slots that would
photobomb the take. This is the **one** record-time exception to
compose-time polish: hiding is cheap to redo, and a hidden element cannot be
un-hidden by a recompose, so keep the list to things you'd never want in any
cut. Lint-check with a probe: hidden elements still take their layout space.

## Produced look: frame, brand, caption styles, presets, chapters, poster

Everything here is compose-time and opt-in — a storyboard without these keys
renders exactly as before, and every tweak is a recompose. Frame and cards
are headless-Chrome-rasterized PNGs over core `pad`/`overlay` filters, so the
look is portable across ffmpeg builds. Read the report (`output/report.json`)
and `aidemo frames` after the first render with a frame: the canvas is bigger
than the recording, so check that captions and chips sit where you expect.

**`frame`** — the "Screen Studio" look: the recording becomes a rounded,
shadowed window on a styled canvas, with captions in the padding band below.
```json
"frame": { "chrome": "mac", "url": "app.example.com", "padding": 56, "radius": 14 }
```
- `padding` (default 48, logical px) grows the canvas on every side; the
  canvas is `(width + 2·padding) × (height + 2·padding [+ 40 chrome])`. With
  `output.preset`/`width`/`height` set, the padding grows on one axis so the
  canvas already has the target aspect — the resize is a pure scale, never
  letterbox bars around the frame.
- `background`: any CSS color/gradient. Default: a dark gradient tinted with
  `brand.accent` when set.
- `radius` (default 14), `shadow` (default true).
- `chrome`: `"browser"` (neutral dots + address pill) or `"mac"` (traffic
  lights). `url` (wins) or `title` fills the pill; omit both for an empty bar.
  `"url": "auto"` **tracks the page**: each scene's pill shows the host (plus
  path) the scene is actually on, taken from the take's `goto`s — use it for a
  demo that moves between hosts, where one fixed address would be a lie. The
  pill only changes at scene boundaries (it's a time-gated overlay, not a live
  browser).
  For a phone-sized take (`video: {width: 390, height: 844}` — record at the
  mobile viewport) use `"iphone"` (rounded bezel + dynamic island) or
  `"android"` (bezel + punch-hole): no bar, `radius` defaults to 40, and the
  camera cut-out sits over the top of the video, so keep the app's own status
  bar area clear or accept it being covered. Pair with `output.preset:
  "short"` for a 9:16 export — the padding grows to fill the aspect.
- Zoom, cursor, attention overlays and redaction all happen **before** the
  frame, so they ride inside the window; captions, keystroke chips, cards and
  the watermark render at the canvas size.

**`brand`** — one place for identity, applied everywhere it should show:
```json
"brand": { "logo": "brand/logo.png", "accent": "#3b82f6", "font": "Inter, sans-serif",
           "watermark": { "position": "bottom-right", "opacity": 0.85, "scale": 0.11 } }
```
- `accent` → intro/outro rule color (unless the card sets its own), the frame
  gradient tint, and the default attention color (`attention.color` wins).
- `font` → cards, captions (`captions.font` wins), callouts, frame chrome. Use
  a family that exists on the render machine; the fallback is the system sans.
- `logo` (png/svg/jpg, relative to the demo dir): drawn above the rule on
  intro/outro cards and, unless `watermark.enabled:false`, as a watermark over
  the content at `position` with `opacity` (0–1) and `scale` (fraction of the
  frame width, default 0.11). A missing file is a compose warning
  (`brand-logo-missing`), not a failure.

**Caption styles** (`captions`, top level): `style` is `"pill"` (default —
centered rounded box), `"bar"` (full-width band flush with the frame edge; the
usual choice under a `frame`), or `"none"` (no captions burned — use the
sidecar files or the subtitle track below instead). `font`, `size` (default
30, logical px), `color`, `background` (any CSS) restyle the strip;
`position` still flips per scene / automatically.

**Caption files and subtitle track.** Every compose writes
`output/final-demo.srt` and `output/final-demo.vtt` (`final-demo.<lang>.*`
for language renders) beside the video, **timed to the final video**: every
cue is shifted by the intro card's length, exactly like the burned strip and
the narration. That's what a player or host (YouTube, Loom, Confluence, an
LMS) wants when it loads captions by file name. `generated/captions.*` stay
narration-relative (t=0 is the first narrated word) for the engine's own
use, so don't ship those next to a video that has an intro card. With
`captions.track: true` compose also muxes the same cues into the MP4 as a
`mov_text` subtitle track, tagged with the narration language (`--lang`, else
the storyboard's `language`, else English) and **off until the viewer turns
it on**. Re-composing replaces the track rather than adding another. For
captions a viewer can toggle instead of burned ones, combine
`style: "none"` with `track: true`; with burned captions as well, a viewer
who turns the track on sees them twice (lint note `caption-track-burned`).
`report.json` → `captions.srt` / `.vtt` / `.track` record what was written.

**Output presets** (`output.preset`) fill `width`/`height`/`fit` when you
don't set them explicitly: `youtube` 1920×1080, `short` 1080×1920,
`readme-gif` 960×540, `x` 1280×720 — all `fit:"contain"` (letterbox, never
crop). Explicit `width`/`height`/`fit` win over the preset.

**Chapters** (`output.chapters: true`): the MP4 gets one chapter marker per
scene at its content start (after the intro card), named from the scene's
`title` (or its `id`). YouTube, QuickTime, VLC and mpv show them as a
navigable table of contents. Give every scene a short `title` when you turn
this on.

**Walkthrough** (`output.walkthrough: true` — honoured by `render` *and* by a
standalone `compose` — or `aidemo walkthrough <dir>` / the `walkthrough` job any
time after a render): one take → several
artifacts in `output/walkthrough/`: `index.html` (one card per scene with
its payoff frame, title, narration and a jump-to-time button over the video;
← / → keys step through, Enter plays from a step), `guide.md` (the same as a
README/SOP section: heading + frame + narration per scene), `scene-NN-<id>.png`
frames, the SRT/VTT captions (timed to the video, like the sidecars; the
page's player offers them as a captions track), and `walkthrough.json`. Frames come from the
**final** video, so they carry zoom, cursor, overlays and the frame. Scene
`title`s name the steps (falling back to ids).

**Poster** (`output.poster: true`): also writes `output/poster.png`
(`poster.<lang>.png` for language variants) — the first content frame after
the intro card, for READMEs, social cards and `<video poster>`. The path is
in `report.json` as `poster`. It skips past a blank opening (below), so the
poster isn't a white rectangle; `"poster": 4200` takes the still at that
millisecond instead, when you want a specific moment.

**Blank opening** (`output.trimLeadingBlank: true`): a take that starts on a
page still painting opens on white/blank frames. With this on, compose trims
the blank lead of the first scene down to `output.blankOpenCapMs` (default
100 ms kept) and re-aligns the scene's cursor, zoom and anchors to the trim.
Compose always *measures* the opening either way — on the page footage,
before captions and overlays — and reports it as `blankOpenMs` plus a
`blank-open` warning past ~250 ms; `aidemo lint` forecasts the same pitfall
from a first scene that opens with a `goto` and no wait.

"Blank" means *empty*, not *static*: one colour covering the frame **and** no
text or outlines beyond a cursor-sized mark. A white pre-paint or a solid
splash (any colour, black included) is blank; a motionless page that shows
something — a dark terminal with a prompt line, a login box on a big solid
background — is content, so it is never trimmed or warned about. The same
test guards the freeze-hold tail trim (`blank-tail`). A frame showing only a
cursor, a lone `$` or a small spinner still reads as blank.

## Capture resolution (`video.deviceScaleFactor`)

`video: {width, height}` is the **logical** viewport — the CSS px the page
lays out in. `deviceScaleFactor` (1–3, default 1) is how many real pixels each
of those gets, exactly like a Retina display: `{"width": 1280, "height": 720,
"deviceScaleFactor": 2}` records a 2560×1440 file of a 1280×720 page. Text and
UI keep their on-screen *size* but get twice the pixels, which is the fix for
a demo that looks soft after a zoom or a 1920 export, and for mobile-viewport
takes whose small type turns to mush. Cost: bigger raw footage and a slower
compose — 2 is enough for any delivery size; 3 is for stills. Bumping it
changes the recording, so it's a re-record, not a recompose. `aidemo lint`
warns when a viewport that small is about to be blown up on export
(`viewport-legibility`).

## Motion blur & cursor

Two more compose-time polish keys, both opt-in and portable (baseline `tmix` /
`overlay` — no `drawtext`/`subtitles`). Omit them and the render is byte-for-byte
the old behavior.

**`motionBlur: {frames?=3}`** — averages a small sliding window of frames so fast
motion (the cursor gliding, an eased scroll, a zoom pan) gets a subtle trail.
Static UI is untouched — identical frames average to themselves, so only moving
pixels blur. `frames` is the window size (2 = whisper, 3 = default, up to 6 for a
heavier smear). Pure post-processing over the content — recompose to tune it.

**`cursor: {hidden?, hideScenes?, scale?}`** — moves the cursor from a *baked*
record-time artifact to a *compose-time layer*, so you can style it **post-hoc,
without re-recording**:
- `hidden: true` — no cursor at all (clean product shots; a `still` grabbed in
  this mode is cursor-free too).
- `hideScenes: ["s5"]` — hide the cursor only on those scenes (e.g. a
  full-screen result or confirmation).
- `scale: 1.3` — resize the cursor (1 = the 24px baseline arrow).
- `color`, `outline` (stroke color), `outlineWidth` (0–6) and `halo: true`
  (a soft dark glow behind it) — make the cursor readable over a brand-colored
  or busy surface, where a plain white arrow disappears. `halo` is the
  one-key fix; `outline` is for matching a brand palette exactly.

How it works: with a `cursor` block present, `record` leaves the take
**cursor-free** and logs the cursor path into `timeline.json`; `compose` draws
the cursor as an overlay along that path (over the content, so it zooms and pans
with the frame, exactly like a baked cursor). This means the cursor block must be
present **when you record** (so the clean take + path exist) — after that, every
hide/resize is a recompose, never a re-record. Without the block, the cursor is
baked at record time as before (the default).

## Action vocabulary

A `target` is `{selector}` or `{frame,selector}` or `{named:"composer"}`.
Every action also accepts `comment?`, `optional?` (best-effort, see below),
`retry?` (0–5 extra attempts, interactions and `assert` only, a beat apart —
for UI that re-renders under the cursor) and `anchor?` (land this action on a
`{{@name}}` word in the narration — see *Narration-anchored beats*):
- `{op:"goto", url}` — waits for `domcontentloaded`, then (capped at ~3.4 s)
  for the network to go quiet and fonts to load; that extra wait is recorded
  as trimmable idle (`"load"`), so a first click never lands on a skeleton
  screen and the take doesn't get longer for it.
- `{op:"type", target, text, humanize?}` — human-cadence typing
- `{op:"press", key}` — e.g. "Enter"
- `{op:"click", target, followPopup?}` · `{op:"hover", target, anchor?,
  offset?}` — `anchor` (`"center"` default, or `"edge"|"top"|"bottom"|"left"|
  "right"`) and `offset:{x,y}` aim the pointer at a *part* of the element:
  `"anchor": "top"` hovers the top edge of a row so the tooltip it opens isn't
  covered by the cursor, `"edge"` parks just outside it.
  
  `followPopup:true` handles a link/button that opens a **new tab**
  (`target=_blank`, `window.open`): the tab is closed and the recorded tab
  navigates to its URL. The take is one window — a second tab is never in the
  video, so there is no `newTab`/`switchTab`; write the story in one tab.
- `{op:"back"}` — browser history back, same readiness wait as `goto`.
- `{op:"dialog", action?="accept"|"dismiss", promptText?, holdMs?, required?}`
  — **arm a native dialog handler** for the *next* action in the scene.
  `alert`/`confirm`/`window.print` and friends block the page and are invisible
  to a recording otherwise (Playwright auto-dismisses an unhandled dialog, so
  the take silently loses the step). Put the `dialog` action immediately
  **before** the click that triggers it; `holdMs` waits before answering (the page
  stays paused, so the moment reads as deliberate), `promptText`
  answers a `window.prompt`, and `required: true` fails the scene if no dialog
  ever appeared (the default is best-effort).
- `{op:"select", target, value? | label?}` — native `<select>`: the cursor
  clicks it, the option is committed programmatically (the OS dropdown never
  paints into a recording), `change` fires.
- `{op:"drag", target, to:{target} | to:{x,y}}` — press on `target`, glide
  with the cursor, release on the destination (pointer-event and HTML5 DnD
  libraries both see a real drag; the cursor path is recorded).
- `{op:"upload", target, files:[…]}` — attach files: `target` is the file
  input (set directly) or the button that opens the file chooser (clicked; the
  chooser is answered headlessly, no OS dialog in the take). Paths resolve
  against the demo dir (`input/sample.csv`); a missing file fails the take.
- `{op:"scrollTo", target, easing?, durationMs?, state?, settleMs?}` ·
  `{op:"scrollBy", dy, target?, easing?, durationMs?, settleMs?}` — easing
  presets: `"smooth"` (default) | `"snappy"` | `"glide"` | `"linear"`.
  `scrollBy` with a `target` is **scoped to that element's own scroller**: the
  wheel is dispatched over it and `dy` is clamped to the room its nearest
  scrollable ancestor has left, so a bottomed-out inner panel never chains the
  wheel to the page and slides the whole app off-screen (the log shows the
  clamp). `settleMs` waits until the scroll position has been still for that
  long (≤3 s) instead of a fixed pause — use it on smooth-scrolling pages
  before a click. `scrollTo … state:"attached"` accepts a zero-size mount
  point (see `waitFor`).
- `{op:"focus", target, scale?, holdMs?}` — deliberate zoom beat on an element
  without clicking it (needs top-level `zoom` enabled)
- `{op:"still", name}` — **screenshot mode**: mark a named still at this beat.
  A pure timeline marker (no screenshot at record time); `aidemo stills` /
  `render` extract `output/stills/<name>.png` from the clean take. See *Stills /
  screenshot mode* below.
- `{op:"waitFor", target, timeoutMs?, state?}` — normal wait (fires instantly
  if the selector already matches — no good for in-place changes). Default
  waits for **visible**; `state:"attached"` only requires the element to be in
  the DOM — for a lazily-filled empty `<div>` (0 px tall until something
  mounts into it on scroll), which is never "visible" and would time out. A
  timeout names the total budget waited (`not visible after 30000ms (budget
  30000ms)`), not Playwright's last poll chunk.
- `{op:"waitForWidget", target, textMatches?, label?, timeoutMs?}` — **records
  the wait as idle** so compose trims/speeds it. Use for every ChatGPT
  "thinking" wait for a brand-**new** widget. When a prompt could render
  either of two widget types that share the selector (e.g. carousel vs compare
  both carry `button[data-add-id]`), pass `textMatches` (case-insensitive regex
  on the new widget's text) with a string unique to the type you expect — an
  unqualified wait passes on the wrong widget and the desync only shows in
  review.
- `{op:"waitForReply", selector?, textMatches?, label?, timeoutMs?}` — wait for
  a **new TEXT-ONLY assistant reply** (a tool that answers without a widget,
  e.g. a delivery-options lookup) — the main-frame twin of `waitForWidget`:
  assistant-message count growth + generation finished, always recorded as
  trimmable idle. `selector` defaults to ChatGPT's message nodes
  (`[data-message-author-role="assistant"]`); `textMatches` additionally
  asserts the finished reply's text (fails the scene if the model answered
  off-script).
- `{op:"waitForChange", target, textMatches?, timeoutMs?, idle?, label?}` —
  wait for an **in-place mutation** of an existing element (the gap between
  waitFor and waitForWidget). Use after a widget-side click that re-renders the
  SAME widget: click-Add renders the basket bar into `[data-cart-bar]`; a qty
  `±` re-renders the row. Pass `textMatches` (case-insensitive regex on the new
  text) to wait for a specific state, e.g. target the qty display and pass
  `"2"` for a 1→2 re-render. `idle:true` records it as trimmable idle like
  `waitForWidget`.
- `{op:"pause", ms}` — a deliberate on-screen beat (not trimmed)
- `{op:"moveTo", target}` · `{op:"moveTo", x, y}` — glide the cursor to an
  element's center or an absolute viewport point **without clicking**: park it
  out of the way before a reveal, or point at what the narration names.
- `{op:"assert", target?, textMatches?, url?, timeoutMs?=5000}` — **prove the
  payoff happened**: polls until `target` is visible (and its text matches
  `textMatches`, RE2-compatible regex, no inline flags — use `[Cc]onfirmed`) and/or the
  page URL matches `url`; otherwise **fails the take with a named error**
  (`assert failed after 5000ms: text "…" does not match /…/`). Put one after
  the moment the demo exists to show (order confirmed, item added) so a
  spinner never ships as a video. `optional:true` turns a miss into a logged
  skip. Pair it with `select`/`drag`/`upload`: assert the visible result
  (`"3 files attached"`, the dropped card) — the actions themselves only prove
  the input was delivered.

Target `last`/`nth` pick among matching **frames** on framed targets and among
matching **elements** on plain (frameless) targets — e.g.
`{selector:"[data-message-author-role=\"assistant\"]", last:true}` is the
newest reply.

**Selector gotcha — nested label text:** for buttons whose label sits in a
nested text node (common in react-native-web, MUI, and icon+label buttons like
`<button role="button"><svg/><div>Library</div></button>`), prefer
`:has-text("Library")` over `:text-is("Library")`. Playwright's `:text-is`
matches the *smallest* element whose text equals the string — the inner
`<div>`, not the clickable wrapper — so
`[role="button"]:text-is("Library")` matches **0 elements** and fails the
take, while `[role="button"]:has-text("Library")` matches the button (the
player takes `.first()`).

Any action also accepts **`optional: true`** — best-effort: when its target
never appears or the interaction fails, the player logs and continues instead
of failing the take. Use it for state-dependent one-time UI, e.g. collapsing
the ChatGPT sidebar persists in the Chrome profile, so a re-run finds the
close button absent and a required click would kill the run. Optional
interactions (click/type/hover/scrollTo/focus) probe ~3 s for the target
instead of stalling out the full action timeout; optional waits honor their
own `timeoutMs` and then continue. Don't mark actions the demo's visuals
depend on — a skipped optional action is only a log line. (In `--golden`
probes, optional actions always record `ok: true` and no `found`, keeping the
baseline deterministic.)

Typing into the composer while the prior reply is still streaming is safe: the
player waits the composer out and **records that wait as trimmable idle**, so a
long streaming turn can't blow the next scene past its narration.

High-fidelity capture: `capture: "native"` (macOS ffmpeg screen grab; terminal
needs Screen Recording permission) or `"obs"` (OBS via obs-websocket; scene =
Display Capture of the primary screen). Both require a headed browser. Default
remains Playwright's built-in recorder.

**⚠ Frame-review every native/OBS take before publishing — a bad crop can
leak your desktop.** These modes record the REAL screen and crop to the
browser viewport afterwards; a wrong crop silently ships whatever else is on
screen (desktop icons, notifications, permission dialogs, other windows) into
the video. The recorder measures the window via CDP, sizes it to the
storyboard viewport, and **aborts** when the computed crop doesn't match the
viewport instead of shipping a mis-cropped take
(`AIDEMO_NATIVE_CROP_UNSAFE=1` downgrades the abort to a loud warning — only
for debugging, and then review every frame). No automatic check can see
everything, so eyeball the frames anyway.

**⚠ The wrong-window failure mode (and the guard against it).** Perfect
geometry still doesn't prove the right *pixels* were recorded: a screen grab
captures whatever is painted at the crop rectangle, so if the driven browser
window is occluded by another window, sitting on a different display than the
captured one, or covered by a notification, the take shows *someone else's
window* — the automation itself succeeds (selectors match, timeline is
written), so nothing else fails. That's both silent garbage and a privacy
hazard (whatever was on screen — a password manager, DMs, an OTP page — ships
in the "publish-ready" video). The recorder raises the browser window before
capture and, after cropping, **verifies the captured content against a CDP
screenshot of the page** taken at stop time, aborting on a mismatch (same
`AIDEMO_NATIVE_CROP_UNSAFE=1` escape hatch). Keep the browser window
front-most and unoccluded on the captured display for the whole take — or use
the default `--capture playwright`, which records the page buffer directly
and is immune to occlusion and to anything else on your screen. `record` also preserves the
previous take as one `.prev` generation (`recordings/raw.prev.*` +
`generated/timeline.prev.json`) instead of deleting it, so a bad re-record
never destroys the last good take — copy the `.prev` files back over the
current ones to roll back.

## Stills / screenshot mode

One storyboard can also emit **named still images** — for READMEs, docs, blog
posts, and app-store / listing media — from the *same* take that produces the
video. No second tool, no separate capture pass.

Drop a `still` marker wherever you want a frame:

```json
{ "op": "still", "name": "hero" }
```

It's a **pure timeline marker** — like `focus`, it records *when* (timeline
time) but takes no screenshot during recording. The PNG is extracted at
**compose time** from the recorded take:

- `aidemo stills <dir>` (MCP `stills` job) extracts every marker from an
  existing recording into `output/stills/<name>.png`. It reads only
  `timeline.json` + the raw take — **no API key, no re-record** — so re-running
  it (or adding a new marker + re-recording) is cheap. This mirrors the rest of
  the engine's "polish is a re-extract, never a re-take" rule.
- `aidemo render <dir>` (and the MCP `render` job) runs the extraction
  automatically whenever the storyboard contains any `still` marker.

**Stills come from the CLEAN take** — the raw recording, before captions, zoom,
or title cards are burned in. That's deliberate: a still is the bare product UI
at that instant, exactly what a README or a store listing wants, not a frame
with a caption pill across it. They're written at the recording's native
resolution — the storyboard `video` size (1280×720 by default); a `native`/`obs`
retina capture yields correspondingly larger stills.

The timeline→frame mapping is the same one compose uses to sync scenes:
`frame_time = marker.tMs + timeline.leadInMs`. Place the marker **after the page
settles** (e.g. right after a `scrollTo`, before a `pause`) so the extracted
frame isn't mid-transition — the marker itself waits a short beat before
recording its time for exactly this reason.

**Names must be unique and file-safe.** Each `name` becomes `<name>.png`
(letters, digits, dot, dash, underscore). Duplicate names across the storyboard
are a **hard error** at extraction, so one still never silently clobbers
another.

## ChatGPT Apps SDK recording — hard-won facts (READ before a ChatGPT demo)

> **App-specific.** This whole section applies only when the demo *subject* is a
> ChatGPT Apps SDK widget (an app embedded inside chatgpt.com). For a plain web
> app (a marketplace, a dashboard, a SaaS UI) skip it entirely — you just author
> `goto`/`type`/`click`/`scrollTo` against the site's own selectors.

Confirmed by recording a real production shopping app (2026-07-06). The engine
already handles the frame/timing/stealth cases below; you mostly need to author
correctly.

**Profile state is the silent failure.** The recording profile persists cookies
and localStorage between takes — including anything a `probe` just did. A demo
whose story starts at a first-run gate, an onboarding step, an empty state or a
one-shot flow will *skip that beat* on the next take and record the opposite of
what the narration says, with nothing failing and nothing to see in review.
- Record such demos with **`--fresh`** (`record`/`probe`/`render`): the take
  runs against a wiped throwaway profile in the demo dir, so every run starts
  from a clean browser identity. Not for logged-in demos — a fresh profile has
  no login.
- Otherwise `record` warns when the profile already holds state for the
  storyboard's first `goto` origin. When that state is deliberate (a login, a
  cookie gate you seeded), acknowledge it with `--profile-seeded` /
  `setup.expectState: true` — seeding via `setup.storageState`/`cookies`
  implies it — so the log stays readable.
- **`aidemo profile path`** prints the shared profile's location (handy when
  the engine came from Homebrew or an npx cache); **`aidemo profile reset`**
  wipes it.

**Login & profile (the crux).**
- Use a dedicated Chrome profile logged into ChatGPT with the app's dev
  connector enabled (`AIDEMO_CHROME_PROFILE` or the `profile` option). Run
  **headed**; quit any Chrome on that profile first (Playwright needs the
  lock — `record` detects a still-running Chrome on the profile and aborts
  with a clear message, and cleans up a stale lock from a crashed Chrome).
- You **cannot copy** an existing ChatGPT login in: real Chrome encrypts
  cookies with the macOS Keychain, but Playwright launches with
  `--use-mock-keychain --password-store=basic`, so copied cookies won't
  decrypt. Log in **once** in a Chrome that uses the *same* mock store, then
  quit and record. **`aidemo login [profile]`** does this for you: it opens a
  normal Chrome on the recording profile with those flags, waits for you to
  log in and quit, then reports the profile ready. (Manual equivalent:
  `open -na "Google Chrome" --args --user-data-dir=<profile> --password-store=basic --use-mock-keychain https://chatgpt.com/`
  — a normal window like this also dodges Google's SSO automation block.)
- **Your own signed-in Chrome (`--chrome-profile`).** `record`/`probe`/`render`/
  `inspect` accept `--chrome-profile [default|<user-data-dir>]` (+
  `--chrome-profile-dir "Profile 1"`; env `AIDEMO_CHROME_PROFILE_FROM` /
  `AIDEMO_CHROME_PROFILE_NAME`). Chrome 136+ refuses automation on, and locks,
  its live default profile, so aidemo copies `Local State` + the chosen profile
  folder (copy-on-write on APFS; caches, history and extensions skipped) into a
  temp user-data dir, launches real Chrome on the copy WITHOUT
  `--use-mock-keychain --password-store=basic` (so Chrome itself decrypts its
  cookies via the macOS Keychain — click Allow on the "Chrome Safe Storage"
  prompt), and deletes the copy afterwards. aidemo never reads, decrypts or
  exports a cookie. Use `--headed` (Cloudflare blocks headless). If a site still
  shows its login page, the copied cookies were not decryptable by the Chrome
  that launched the clone — use the persistent real-keychain profile instead:
  `aidemo login --own` (sign in once, then quit Chrome), and record with
  `--chrome-profile own` (profile lives in `~/.aidemo/chrome-profile`, outside
  the npx cache; override with `AIDEMO_OWN_CHROME_PROFILE`).
- Cloudflare: the engine launches with
  `--disable-blink-features=AutomationControlled` so `navigator.webdriver` is
  false and the profile's real `cf_clearance` is honored (otherwise you get a
  "Verify you are human" wall mid-record).

**Widgets render in a NESTED iframe.** The app UI is inside an
`<iframe name="root">` (about:blank) within the
`*.web-sandbox.oaiusercontent.com` sandbox — a single-level `frameLocator` only
reaches the empty wrapper, and ChatGPT renders **two** sandbox iframes per
widget (one populated, one empty). The engine auto-descends and picks the
populated frame **when your `frame` selector contains `oaiusercontent`** — so
declare:
`"widget": "iframe[src*=\"web-sandbox.oaiusercontent.com\"], iframe[src*=\"<app>\"]"`.
Always set `"last": true` on widget targets (newest widget for this turn).

**Authoring rules that actually work:**
- **Prefix every prompt with the app name** ("YourApp, …") or the model does a
  plain web search instead of calling the app.
- **`humanize: false`** on composer typing — fast typing keeps each scene's
  *active* video shorter than its narration, so compose freeze-holds/gently
  slows the widget (good dwell) instead of speeding past it. Human-cadence
  typing flashed widgets.
- **`waitForWidget` on every reply** — the engine waits for a *new* widget
  (match count grows past a pre-send baseline) and folds the "generation
  finished" wait + a composer clear into the trimmed idle span, so multi-turn
  prompts don't interleave.
- **Drive a tool by clicking its widget button when the model is unreliable.**
  Some tools (e.g. checkout) the model narrates in text instead of calling — a
  typed prompt produces no widget. Use a `click` on the widget's own control
  instead, e.g. `{op:"click", target:{frame:"widget", last:true,
  selector:"button[data-cart-act=\"checkout\"]"}}`.
- **Real-world widget hooks** (from a production shopping app — widgets use
  inline styles + `data-*`, not `data-testid`; yours will differ, so confirm
  with a probe): carousel/product-card = `button[data-add-id]`; cart =
  `button[data-cart-act]` (inc/dec/remove/`="checkout"`); external hand-off =
  `button[data-ext-href]` (`:has-text("checkout")` to distinguish the checkout
  CTA from a card's "View" link).
- **External checkout opens a NEW TAB** (a separate page, *not* in the video).
  End the scene on the visible hand-off CTA and let narration cover the jump.
  (Recorder keeps the largest `.webm` so the stray new-tab recording is
  discarded.)
- Collapse the sidebar (`[data-testid="close-sidebar-button"]`) to hide
  chat-history PII and clean the frame — and mark that click **`optional:
  true`**: the collapsed state persists in the Chrome profile, so on a re-run
  the close button is absent and a required click would fail the take. Note
  the home screen greets the account by first name for ~2 s — blur or accept
  per the owner.
- **Takes mutate real app state.** Every probe and take drives the live app —
  a `log_meal` demo actually logs a meal, an `add_to_cart` demo actually fills
  a cart. Probe + a few takes will drift your app's data; reset/re-seed your
  fixture or test account between the probe and the take (and between takes)
  if the demo depends on its starting state.
- **Widget-side mutations render in the SAME widget, not a new one** (v2
  recording, 2026-07-06): click-Add renders a basket bar into the widget's
  `[data-cart-bar]` slot; the cart's `±` re-renders the row in place. Wait with
  **`waitForChange`** on the mutating element (`{op:"waitForChange",
  target:{frame:"widget", last:true, selector:"[data-cart-bar]"},
  textMatches:"checkout"}`) — it waits for the element to actually change,
  unlike `waitFor` (fires instantly on a stale match) or `waitForWidget` (times
  out — no new widget). A bare `pause` races the server.
- **Widget-initiated tool results are invisible to the model** (v3 recording,
  2026-07-06): a widget-click `add_to_cart` returns its result to the widget
  only — the model never learns the session id, so a later *prompted* "show my
  basket" can render an EMPTY cart. (v2's adjacency success was luck, not
  contract.) Rule: a flow that needs model-side cart continuity must make its
  FIRST cart mutation a typed/model-invoked one; after that, widget clicks
  (qty `±`, checkout) are safe.
- **Dev-connector widgets carry a "CSP off" badge** on their header (new since
  2026-07-06). Cosmetic, appears in every frame, not fixable app-side (CSP
  `_meta` verified riding `resources/read`) — accept it, or frame zooms to keep
  the header out of the payoff shots.
- **Pin prompts to exact catalog titles.** A fuzzy product reference ("Gold
  Standard 900 g") can trigger an intermediate model search that renders a
  "0 products found" widget mid-video. Use the product's exact catalog title in
  the prompt.
- **Don't hand-author scrolls before widget clicks** — the player self-scrolls:
  sandbox iframes are out-of-process, so a scroll from inside the widget can't
  move ChatGPT's page; `boxOf` wheels the main scroller until the target sits
  in the viewport band, and `humanClick` hit-tests and dodges overlays
  (ChatGPT's floating scroll-to-bottom arrow otherwise eats coordinate clicks
  aimed at widget footers).
- **ChatGPT can hijack a turn with an A/B "Which response do you prefer?" eval
  screen** (two text responses, no widget, blocks on a human choice), or a
  consent wall. The player runs **best-effort interruption handlers** before
  composer typing and inside the widget wait — they try to dismiss these and
  log what they did. When one can't self-resolve, the scene still fails, but
  with a *named* error + a screenshot in `logs/` (so you can see it was
  platform roulette, not your storyboard). Selectors for these handlers track
  live ChatGPT and may drift; a re-run is still the reliable fix.
- **Cheap live probe before a full take**: a probe runs the storyboard
  **record-only** with narration optional — a 3-scene probe (search → click →
  prompted follow-up) answers selector/continuity questions in ~90 s without
  spending TTS or a full take. On a bad selector it leaves
  `logs/fail-<scene>-<n>.{png,json}` (screenshot + which frames matched).
- **A failed take is salvaged, not lost**: `record` writes a partial
  `timeline.json` and keeps the main recording even when a late scene fails, so
  a scene-7-of-7 failure doesn't discard the good footage. Then **resume
  instead of re-recording**: `record {fromScene: "s7"}` (CLI `record <dir>
  --from-scene s7`, also on `render`) keeps the earlier scenes' footage and
  timeline, replays their actions at speed only to rebuild the app state, and
  records from `s7` on. Reuse is guarded by a per-scene hash of the actions
  (+ hide/redact/viewport/cursor mode/`setup`/`params`): an edited earlier
  scene refuses with "resume from `<id>` or earlier". A resume must also keep
  the same capture mode and viewport as the take it continues — compose refuses
  a timeline whose raw files differ in size rather than misplacing every
  overlay on the reused scenes.
- **Flows you cannot replay**: when the demo *earns* one-shot state (a balance
  goes 10 → 20, an invite is consumed, a coupon burns), `--from-scene` is not a
  speed optimisation — it is the only correct retry. A full re-record replays
  actions against an app that has already moved on, so it either fails or
  records the wrong numbers; resuming keeps the earned footage and picks up at
  the scene that broke. Pair it with `setup.expectState: true` so the
  carried-over-state warning stays quiet on the seeded profile.
  **But a plain resume still *replays* the earlier scenes' actions** to rebuild
  state — on a state-earning flow that replay itself fails (the first scene
  waits for a "stranger" element the profile no longer shows). Add
  `--no-replay` (`record`/`render`, `{noReplay: true}`) to skip the replayed
  scenes' actions entirely and trust the profile as it stands; the scene you
  resume from must then open with its own `goto`. This is also how you record
  one storyboard across two real days (day 0 today, day 1 after the app's
  date rolls over) on one profile.
  The same flag is the cheap way to re-shoot
  a tail you changed after an approved take.

`init_demo` / `aidemo init` scaffolds a storyboard already using all of the
above.

## Parameterized storyboards & variants

One storyboard, many personalized renders (per prospect, per segment). Declare
template params, reference them as `{{name}}`, then override per run or render a
whole matrix at once.

**Declare** a top-level `params` map (name → default value). Every declared
param needs a default so the storyboard still renders with no overrides (and so
`validate_storyboard` stays green):

```json
{
  "title": "{{customer}} — supplement finder",
  "params": { "customer": "there", "query": "whey isolate under 30 euros" },
  "scenes": [
    {
      "id": "s1",
      "narration": "Hi {{customer}}! Just tell DemoFit what you need.",
      "actions": [
        { "op": "goto", "url": "http://localhost:8787/" },
        { "op": "type", "target": { "selector": "#search" }, "text": "{{query}}" },
        { "op": "click", "target": { "selector": "#search-btn" } }
      ]
    }
  ],
  "intro": { "title": "A demo for {{customer}}" }
}
```

**Where placeholders work:** any storyboard string — narration, action `url`,
`type` `text`, card `title`/`subtitle`, `waitFor*` `textMatches`, voice
`instructions`, even selectors. Not numbers: a `{{n}}` in a numeric field fails
schema validation (put the value in a string field). The `params` defaults
themselves are literal (not recursively substituted).

**Resolution & errors** (both caught at load, before any stage runs):
- an override key that isn't declared → hard error (typo guard);
- a `{{name}}` used but not declared → hard error listing the missing names.

**Override a single render** with repeatable `--param key=value` (CLI) — works
on every storyboard-loading command (`probe`, `record`, `voice`, `captions`,
`compose`, `render`); the MCP tools take an equivalent `params` object:

```bash
aidemo render <dir> --param customer="Acme Corp" --param query="creatine"
aidemo probe  <dir> --param customer="Acme Corp"   # verify the take, zero spend
```

**Consistency across stages.** One resolved param set applies to the whole run,
so a param in narration re-voices + re-captions and one in a url/typed text
changes the recorded take. The resolved set is persisted to
`generated/params.json`, so a later stage-only re-run (e.g. `aidemo compose
<dir>`) reuses the exact same values — pass `--param` again only to change them
(a take-affecting change then needs a re-record, per "polish is compose-time").

**Render a whole matrix** with `--variants variants.json`, an array of
`{ name, params }`:

```json
[
  { "name": "acme",   "params": { "customer": "Acme Corp", "query": "creatine" } },
  { "name": "globex", "params": { "customer": "Globex",    "query": "omega 3"  } }
]
```

```bash
aidemo render <dir> --variants variants.json
```

Each entry renders as an isolated full pipeline into
`output/variants/<name>/` (its own take — content differs; voice hashing still
skips unchanged scenes within a variant). Runs are sequential. Because a variant
renders relative to its own dir, keep any local asset paths (e.g. a music
`track`) absolute.

## Verify before declaring done

### Watch it as a viewer first (every demo, GIF and store video)

`report.json`, `qa` and the store validators prove the file is *valid*. None
of them prove a stranger can *follow* it. Before you call anything done, watch
it as the person it is for: a viewer who has never seen the app, on a phone,
with sound off, deciding in the first 3 seconds whether to keep watching.
Play it at 1x end to end (not just a contact sheet), then answer each line.
A "no" anywhere means the cut is not done:

1. **One idea per scene, enough time per idea.** Count the scenes against the
   runtime. Under ~4 s per captioned scene is a slideshow, not a demo. When it
   does not fit, **drop a scene** (screenshots can carry the rest). Never speed
   up the video to make it fit.
2. **Every result is readable.** The number, the logged card, the confirmation:
   it stands still long enough to read it out loud (≥ 1.5 s, more for a
   number the viewer must compare).
3. **Every caption is readable before the scene ends.** Roughly 1.2 s to find
   the text and 0.3 s per word. A caption gone before it is read is noise.
4. **Nothing flashes.** The moment the scene is *about* (the camera seeing the
   meal, the scan landing, the tap) is on screen long enough to register:
   watch for meaningful stills that freeze detection squeezed into a flash.
5. **Motion stays human.** Sped-up typing, spinners and scrolls are fine up to
   ~2–3x. Past that, screens jump-cut and the viewer loses the thread.
6. **Captions never sit on the app's own text.** If a caption overlaps a
   header, a title or a number, move it to its own band.
7. **The first 3 seconds sell it alone.** Muted autoplay and search results
   show only the opening. The first frame needs a caption plus a recognisable
   result, not an empty screen or a loading state.
8. **Look at it on the target size.** Make a phone-width frame sheet
   (`aidemo frames --sheet`) and check every caption and number is legible there.

Write down what you watched and the answer to each line in your report.
Someone else's "it's too fast" is a check you skipped.

The store edit enforces the mechanical half of this list by default:
- `minHoldMs` 1500 makes every hold last at least that long;
- `maxRate` 3 caps ramps and duration fitting;
- `stillKeepMs` is 500;
- captioned scenes get a reading-time floor;
- in auto layout, captions never go over the app.

The judgement half (one idea per scene, the first 3 seconds, which moment
matters) is yours.

**A selector that matched nothing** fails the take with drift suggestions:
the failure log (and `logs/fail-<scene>-<n>.json`, `driftCandidates`) lists
the interactive elements that most resemble what the selector asked for —
by testid / id / text similarity — each with a unique selector to paste, and
`logs/drift-<scene>-<n>.json` holds the full ranked list. If nothing similar
is on the page, you are on the wrong screen or state (a gate, a stale
profile, a navigation that didn't land): check the screenshot first.

Start with **`output/report.json`** (written by every compose; the `render` /
`compose` job results carry `report` and `warnings`): per scene it records
the recorded length, the narration target, the retime `factor` applied, and
`holdMs`/`holdPct` (how much of the scene is a held frame), plus the tail and
blank-frame trims, `autoIdleMs` (motionless footage `autoIdle` capped, 0 when
off), focus events kept vs dropped, and `warnings[]` —
`scene-freeze` (a scene is >40% held frame), `overrun-trim` (actions ran past
the narration even at the x1.6 ceiling and were cut), `blank-tail`,
`stale-captions`, `focus-dropped`, `cursor-missing`, `anchor-unreachable`
(an anchored action could not reach its word within the retime limits; the
scene's `anchors[]` shows `targetMs` / `landedMs` / `offMs`),
`caption-track-empty` (`captions.track` with no caption cues: run `captions`
first) and `caption-track-failed` (the ffmpeg build could not mux the
subtitle track; the video ships without it and the sidecars still carry the
captions). A held scene
is a storyboard problem, not a compose problem: give it on-screen beats or
shorten its narration, then re-run `voice` + `compose`.

Then run **`aidemo qa <dir>`** (MCP: the `qa` job) on the finished file — a
browser-free, API-free audit of what actually shipped: length vs
`targetLengthSeconds`, a blank opening or blank poster, master loudness (LUFS
/ true peak) and whether the music bed is audible under the narration,
per-scene hold percentage and compose warnings, caption cue stats, and
hygiene checks (a fixed `frame.url` on a demo that visits several hosts, a
non-English demo with ASCII-only chapter titles). `--json` for the structured
report, `--strict` to exit non-zero on any finding.

`render`/`compose` also take **`--strict`** (exit non-zero when compose emitted
any warning — the CI gate), and every warning that has a moment on screen
leaves a PNG in `output/warnings/<name>.png` so you can look at the frame
instead of guessing. For a fast visual scan, `aidemo frames <dir> --sheet`
writes a single contact-sheet PNG (`--columns`, default 5) next to the frames.

Then play (or frame-extract — `aidemo frames <dir>` / the `frames` job)
`output/final-demo.mp4`: cursor glides and clicks pulse, narration matches
on-screen actions, captions are readable and in sync,
no dead air, and the key moment (e.g. checkout confirmed) is actually visible
on screen. If the demo is headed for a README, run the `gif` job — GIFs
autoplay on GitHub; MP4s don't.

Then: if you hit any engine bug, surprise, or workaround this session, file
it now while the context is fresh — the MCP `feedback` tool (title + body;
environment/log context is auto-attached) or `aidemo feedback <dir>` on the
CLI. If nothing came up, skip this.

## Debugging

- **`generated/timeline.json` → `scenes[].actions[]`** is the per-action
  record of the take: `{index, op, target, startMs, endMs, ok, skipped?,
  retries?, warnings?[]}`. Read it to see which action ate the time, which
  optional action was skipped and why, and which action window saw failed
  requests (`"2 failed request(s): 500 POST /api/cart …"`) — the record-side
  twin of `output/report.json`.
- Every run tees its output to `<demo>/logs/<command>.log`; a failed take also
  leaves `logs/fail-<scene>-<n>.{png,json}`. `job_status` surfaces all of these
  paths on failure.
- The fail JSON (and the error text) carries **`failedRequests`**: every
  HTTP ≥400 response and network failure since the previous action, with
  method, URL, status and the first bytes of an xhr/fetch error body. A click
  that "did nothing" because the backend answered 500 looks like a click miss
  in the screenshot; this is where the reason shows up.
- **`output/report.json`** (every compose) says *why* a scene looks slow or
  cut: per-scene retime factor, hold %, trims, and the `warnings[]` list; the
  compose log prints the same warnings. `aidemo lint <dir>` predicts them
  without a browser.
- **`aidemo frames <dir> --every 3`** (MCP `frames`) dumps evenly spaced PNGs
  from `output/final-demo.mp4` into `output/frames/` — look at them instead of
  hand-running `ffmpeg -ss`. `--source raw` samples the latest raw file;
  `--source take` samples the whole recorded take by walking `timeline.json`,
  so a resumed take's earlier scenes are included and each frame is named with
  the scene it came from.
- **Resumed takes** (`--from-scene`): `timeline.json` scenes reused from an
  earlier take carry `source` (their raw file, `recordings/raw.keep-*`) and
  `leadInMs`; `recordings/raw.*` holds only the new tail. `frames --source
  raw` therefore shows the new part only — use `--source take` (or review the
  composed video) to see the whole thing.
- `AIDEMO_KEEP_TMP=1` preserves `.compose-tmp/` intermediates when debugging
  compose.
- Browser: every launch uses system Chrome unless `AIDEMO_CHROME_EXECUTABLE`
  (explicit binary) or `AIDEMO_CHROME_CHANNEL` (`chromium` — Chrome for
  Testing, after `npx playwright install chromium` — `chrome-beta`, `msedge`,
  …) is set; the executable wins. Use `chromium` when a managed Chrome closes
  the automated session after a few seconds ("Target page, context or browser
  has been closed").
- `doctor` checks Node (22+), ffmpeg, the browser in use, Playwright's ffmpeg
  helper, the TTS/STT endpoint (and flags LLM-only servers like Ollama, which
  have no audio endpoints — point `OPENAI_BASE_URL` at a speech server such as
  speaches instead).
- The first take installs Playwright's ~2 MB ffmpeg helper (it encodes the
  recording; once per Playwright version) and logs `installing Playwright's
  ffmpeg helper`. If that download is blocked, the error names the manual
  command; `AIDEMO_NO_AUTO_INSTALL=1` turns the download off.

## Troubleshooting: keep going, then report it

Hit a blocker? Work around it locally first, then file it — the engine is
built so neither has to wait for the other. A failed CLI command prints both
pointers; a failed MCP job carries them in `feedbackHint`.

**1. Re-run just the broken stage.** Every stage is idempotent and cached, so a
retry costs only the part that failed:

| Symptom | Escape hatch |
|---|---|
| Stale or wrong narration (voice changed, cache reused audio it shouldn't) | `aidemo voice <dir> --force` (all scenes) or `--scene <id>` (one); `render --force-voice` |
| One scene's take broke late in a long flow | `aidemo record <dir> --from-scene <id>` — reuses earlier scenes, records from `<id>` |
| A flaky optional step stalls the take | mark that action `"optional": true` (skipped and logged instead of failing) |
| Selector drifted | `aidemo inspect <url> --dir <dir>`; the failed take's `logs/drift-*.json` ranks replacements |
| Captions STT fails / no key / wrong endpoint | `aidemo captions <dir> --offline` (script-timed, no network) |
| Compose looks wrong but the take is fine | fix the storyboard's polish fields and `aidemo compose <dir>` — never a re-record |
| Managed Chrome closes the automated session | `AIDEMO_CHROME_CHANNEL=chromium` (or `AIDEMO_CHROME_EXECUTABLE=<path>`) |
| Playwright's ffmpeg helper download blocked | `AIDEMO_NO_AUTO_INSTALL=1` + the manual command the error prints |
| TTS endpoint down / no key | `AIDEMO_TTS_PROVIDER=local` (`npm install kokoro-js`), or `OPENAI_BASE_URL` → a local speech server |

**2. Pin the engine.** A regression in the moving `stable` tag? Run the
previous release instead: `npx -y github:tandryukha/aidemo#v0.20.0 <cmd>` (any
`vX.Y.Z` tag; `--prefer-online` if npm serves a cached copy). For the MCP
server, put the same spec in your `.mcp.json` `args` in place of `#stable`.

**3. Run a patched engine.** When the fix is a few lines, apply it yourself
and keep working while the upstream PR is in review:

```bash
git clone https://github.com/tandryukha/aidemo && cd aidemo && npm ci
# edit src/…, then use the checkout directly:
node /path/to/aidemo/bin/aidemo.mjs render /path/to/demos/<name>
```

For the MCP server: `"command": "node", "args": ["/path/to/aidemo/bin/aidemo.mjs", "mcp"]`.
Or push the patch to a fork and use `npx -y github:<you>/aidemo#<branch>` — no
local checkout needed on other machines or in CI (`uses: <you>/aidemo@<branch>`).

**4. Report it** (takes a minute, attaches the context for you):

```bash
aidemo feedback demos/<name> --title "voice cache reused audio after switching endpoints" \
  --body "Expected … got … Workaround: voice --force"
```

The MCP `feedback` tool does the same. Both attach engine version, OS, Node,
ffmpeg and the latest log tail; `--dry-run` previews, `--web` opens a prefilled
page instead of filing, and without `gh` the issue is saved to
`docs/feedback-<date>.md` with a prefilled github.com link. Say which
workaround unblocked you — it is the fastest path to a fix, and to a pull
request if you already have one. Set `AIDEMO_NO_HINTS=1` to silence the
failure footer in CI logs.

## Import from Playwright (trace or test file)

When the product already has an e2e test for the flow, don't re-derive the
selectors: `import_trace {file, name}` / `aidemo import-trace <file> --name
<name>` takes a **`trace.zip`** (`npx playwright test --trace on`, or
`context.tracing.start/stop`) or a **`*.spec.ts`** file and writes
`demos/<name>/` with a draft storyboard:

- the run's own actions become beats — `goto`, `fill`→`type`, `click`,
  `hover`, `press`, `selectOption`→`select`, `setInputFiles`→`upload`,
  `waitForSelector`→`waitForWidget`, `dragAndDrop`→`drag`, `expect(...)
  .toBeVisible/toHaveText/toHaveURL/toBeChecked/toHaveAttribute`→`assert`
  (the last two fold the condition into the selector as `>> :scope:checked` /
  `>> :scope[href="…"]`); `toHaveScreenshot` is dropped with a note — it
  asserts pixels, not a story beat; calls that failed in the trace are dropped;
- `getByRole/getByTestId/getByText/getByPlaceholder` and `internal:` engines
  become plain storyboard selectors (`role=button[name="Add to basket"i]`,
  `[data-testid="x"]`, `text=…`); `getByLabel` stays an `internal:label="…"i`
  selector, which `page.locator` resolves to the labelled control;
  `frameLocator` chains become a `frames` entry + `target.frame`;
  `.first()/.nth()/.last()` become `nth`/`last`; in a test file a locator
  parked in a `const` is followed to its use;
- scenes are cut at each `goto` and before a click whose payoff is an explicit
  wait or assertion; narration is `<narrate: …>` placeholders; `_notes` lists
  every approximation (a statement the line-based test parser could not read —
  a page-object helper, say — or an upload whose file you must copy into
  `input/`).

Then write the narration, merge or split scenes to one beat each, and
`probe`. Nothing is inferred by a model — the storyboard is the test, retold.

## Demo as regression test

A probe run is a deterministic replay of the storyboard, so it doubles as a
regression test for the UI it drives: if a selector moves, a page renames a
`data-testid`, or a navigation breaks, the flow changes — catch it as a failed
check, not a user complaint. This is the golden-file pattern (borrowed from
vhs).

`aidemo probe <dir> --update-golden` writes `golden/probe.json`: a **normalized,
timing-free** projection of the probe — per scene, the ordered action outcomes
(`op`, the resolved `target`/selector, `ok`, the element-`found` boolean, and
each `goto`'s `finalUrl`). No wall-clock timings, coordinates, or anything
volatile, so it is stable across runs. Commit it next to the storyboard.

`aidemo probe <dir> --golden` re-runs the probe, normalizes it the same way, and
deep-compares against `golden/probe.json`. On a match it exits 0; on drift it
prints a readable field-level diff (`$.scenes[2].actions[0].found: expected
true, got false`) and exits non-zero. A missing baseline is a clear error
telling you to run `--update-golden` first. In golden mode a failing action is
recorded (`ok:false`) and the run continues, so you get the full diff instead of
an abort at the first break — and each broken selector gets the same
diagnostics as a hard failure: `logs/fail-<scene>-<n>.png` plus
`logs/drift-<scene>-<n>.json` with the nearest interactive elements and their
unique selectors, listed under the diff as `selector drift → …`. Read the drift
file, swap the selector, re-probe. (The MCP `probe` tool takes the same
`updateGolden` / `golden` params and returns `golden.match`, `golden.diffs` and
`golden.drift[]` — `{scene, action, file}` — in its result.)

Wire it into CI so a breaking UI change is a failed check:

```yaml
# after starting your app/fixture server on its expected URL
- run: npx -y github:tandryukha/aidemo#stable probe path/to/demo --golden --headless
```

Regenerate the baseline (`--update-golden`) and re-commit `golden/probe.json`
whenever the flow changes on purpose.

## Captions: Whisper STT vs. offline (script-timed)

Default `aidemo captions <dir>` transcribes the composed narration audio with
Whisper word-level timestamps — real per-word timing, but a plain audio
transcription can still misspell narration (this bit non-English demos hard:
Estonian "uus kuub" came back "Scoop", "AI-treener" came back "EI treener").
To keep the transcript honest, the request is biased with what the engine
already knows about the script:

- **Prompt bias (always on).** Any top-level `knownTerms` glossary, then the
  storyboard's narration text (in scene order), is sent as Whisper's `prompt`, nudging the transcript to converge on
  the actual scripted words/spelling instead of guessing from audio phonetics
  alone — while still keeping real word-level timing from the audio. This
  changes STT output for every non-trivial demo (strictly for the better:
  caption text lines up with the script); there's no flag to opt out of it
  short of `--offline`.
- **Language hint.** A BCP-47/ISO-639-1 code is sent as Whisper's `language`
  param when known, in this priority order: an explicit `--stt-lang <code>`
  → an active `--lang <code>` (multi-language render) → the storyboard's own
  top-level `language` field → unset (auto-detect).
- **`aidemo captions <dir> --stt-lang <code>`** sets the language hint
  directly, independent of `--lang` — use it for a one-off STT fix (or a
  monolingual non-English demo) without editing the storyboard.

**Non-English narration:** prompt bias + a language hint fix the common case,
but Whisper can still misspell unusual or compound words. Add the offenders to
top-level `knownTerms` first — that keeps real word timings. If burned-in
captions still look wrong, **`aidemo captions <dir> --offline` is the
guaranteed-correct fallback** — cues are derived directly from the storyboard
script (correct spelling by construction, since there's no transcription at
all) using each scene's measured duration from `voice.json`; only the timing
*within* a scene is approximate (words spread proportional to length, not
measured speech rhythm). `captions` logs a one-line reminder of this whenever
the resolved language isn't English.

The STT caption step compares each scene's recognized words with its known
script and warns when at least 20% differ. Review those captions before
publishing. `aidemo captions <dir> --align-script` uses the script's spelling
and punctuation while retaining the measured STT word times; words missing
from the transcript are placed between their nearest timed neighbours. This
is useful for misheard names and inflected words. If the spoken narration
actually differs from the script, correct the script or use the original STT
captions instead.

**Cue segmentation.** Cues are broken at sentence ends first, then at clause
punctuation, then before a conjunction, and only then on length — so a cue
stops reading like it was cut mid-thought ("we open the" / "settings panel").
Very short cues are merged forward. Tune per storyboard under `captions`:
`maxWords` (12), `maxCueMs` (6000), `minCueMs` (1000), `maxLines` (2),
`maxCharsPerLine` (38). `captions` logs the resulting cue stats (count, median
length, how many fall under `minCueMs`), and `aidemo qa` flags a run with lots
of flash cues or mid-clause splits.

## Multi-language renders (one take, N languages)

Record the browser flow **once**, then ship the same demo in several languages —
each with its own voiceover and captions — without re-recording. The take (raw
video + `timeline.json`) is language-independent: it replays your action-spec,
which never mentions the spoken words. Only the **narration, captions, and
intro/outro card copy** localize; `compose` already stretches each scene's video
to its own narration length, so a longer or shorter translation just retimes the
shared footage.

Translations are **authored into the storyboard** — the pipeline never calls an
LLM to translate (the capture loop and the render pipeline both stay LLM-free).

**Authoring pattern.** Add a `narrations` map to any scene (language code →
translated text) and, for title cards, an `i18n` map:

```jsonc
{
  "intro": {
    "title": "DemoFit",
    "subtitle": "Find your supplement",
    "i18n": { "de": { "subtitle": "Finde dein Supplement" } }
  },
  "scenes": [
    {
      "id": "s1",
      "narration": "Just tell DemoFit what you need.",           // base language
      "narrations": {                                            // per-language overrides
        "de": "Sag DemoFit einfach, was du brauchst.",
        "fr": "Dites simplement à DemoFit ce qu'il vous faut."
      },
      "actions": [ /* … shared across every language … */ ]
    }
  ]
}
```

A code missing from a scene's `narrations` (or a card's `i18n`) falls back to the
base `narration` / card copy, and the CLI warns which scenes fell back — partial
translation is allowed.

**One-take → N-renders flow.**

1. `record` once (or a full default `render`) — produces the shared take and the
   default-language MP4.
2. For each extra language, run **only** the language-dependent stages against
   the same take:
   `aidemo voice <dir> --lang de` → `aidemo captions <dir> --lang de` →
   `aidemo compose <dir> --lang de`. No re-record.
3. Or use the convenience matrix: `aidemo render <dir> --langs de,fr` records
   **once**, then voices + captions + composes each language. `aidemo compose
   <dir> --langs de,fr` re-composes several languages from an existing take.

**Artifacts are namespaced so a language never clobbers the default:**

| Artifact | Default | `--lang de` |
|---|---|---|
| Per-scene + assembled audio | `audio/…` | `audio/de/…` |
| Voice manifest | `audio/voice.json` | `audio/de/voice.json` |
| Captions | `generated/captions.{srt,vtt,cues.json}` | `generated/captions.de.{srt,vtt,cues.json}` |
| Final video | `output/final-demo.mp4` | `output/final-demo.de.mp4` |

Each scene in `voice.json` records the `provider` and `voice` that spoke it,
after provider defaults, so a take's manifest shows how it was voiced. Manifests
from older engines lack both until the scene is re-voiced or reused.

The **shared** take — `recordings/raw.*`, `generated/timeline.json`,
`generated/storyboard.json` — is not namespaced (that's what one recording feeds
every language). Running without `--lang` is byte-for-byte the old behavior.

**MCP.** `voice`, `captions`, `compose`, and `render` each take an optional
`lang` argument (same semantics; `render` records once then renders that
language). Author the `narrations`/`i18n` maps, then submit one job per language.

**Caveat (honest for v1): only the narration, captions, and card copy change —
the recorded UI does not.** On-screen text stays in whatever language the app
rendered during the take. That's the right tradeoff for a voiceover-led product
demo; if the UI itself must be localized, record a separate take per locale (a
different storyboard) rather than using `--lang`.

**Local-voice reality check.** The in-process Kokoro provider
(`AIDEMO_TTS_PROVIDER=local`) ships **English voices only** — en-US (`af_*`,
`am_*`) and en-GB (`bf_*`, `bm_*`) accents. It's perfect for `en` / `en-GB`
variants (and for validating the matrix offline), but a non-English `--lang`
would be read by an English voice and mispronounced — `voice` warns when you do
this. For genuine non-English speech, render that language with
`AIDEMO_TTS_PROVIDER=elevenlabs` (multilingual) or OpenAI TTS. Set the storyboard
`voice.voiceId` (globally, or per scene) if a language wants a different voice.

## Native capture & store media (iOS Simulator, Android emulator, App Store, Google Play)

Everything above records a **web page in Chrome**. For a **native app** — an
App Store App Preview, a Google Play promo video, a store screenshot set — the
engine has a second, browser-free pipeline with its own project file,
`<dir>/generated/store.json`:

```
store.json ─▶ native-record ─▶ store-video ──────▶ output/store/<preset>[.<lang>].mp4 (+ .poster.png, .report.json)
   (Maestro flows,  (one clip per scene,   (ramps, captions,
    captions, shots)  command marks)        end card, spec check)
              └─────────────────▶ store-screenshots ─▶ output/store/screenshots/<preset>[.<lang>]/NN-<id>.png
```

| Operation | MCP tool | CLI |
|---|---|---|
| Check store.json (schema + files, no device) | `store_check` | `aidemo store-check <dir>` (`--json`) |
| Record the scenes on a device | `native_record` (job) | `aidemo native-record <dir> [--only a,b] [--device <id>] [--boot]` |
| Edit + encode the store videos | `store_video` (job) | `aidemo store-video <dir> [--preset …] [--lang ru]` |
| Screenshot set + Play feature graphic | `store_screenshots` (job) | `aidemo store-screenshots <dir> [--preset …] [--lang ru]` |
| All three | — | `aidemo store <dir> [--no-record] [--lang ru]` |
| Check any file against a store spec | `store_validate` | `aidemo store-validate <file> --preset <id>` (`--json`) |

**Prerequisites.** ffmpeg + Chrome (as always), plus for recording: Xcode's
`xcrun simctl` (iOS) or the Android SDK's `adb` (+ `emulator` for `--boot`;
found on PATH or under `$ANDROID_HOME`), and **[Maestro](https://maestro.mobile.dev)**
for `flow` scenes. `store-video` / `store-screenshots` need no device.

**Same principles as the web pipeline.** No LLM drives a take: a scene is a
**fixed Maestro flow** (or a fixed list of simctl/adb `steps`), so a re-record
replays it. Polish is edit-time: changing a caption, ramp, hold or preset is a
`store-video` re-run, never a re-record.

### The device

```json
"device": { "platform": "ios", "id": "iPhone 17 Pro Max", "appId": "com.example.app",
            "cleanStatusBar": true, "appearance": "light" }
```

- `platform` `ios` | `android`. `id` is a simulator UDID or name / an adb
  serial or AVD name; omit it to use **the one booted device** (with several
  booted, the run stops and lists them — name one).
- The engine **never boots a device unless you pass `--boot`**, and then shuts
  down only what it booted. Prefer recording on a device that is already up.
- `cleanStatusBar` (default true): 9:41, full battery and bars for the take
  (`simctl status_bar` / Android demo mode), restored afterwards.
- Record on the device size the store wants: an **iPhone 6.9"** simulator
  (1320×2868) for the App Preview and iOS screenshots; a 1080-px-wide phone AVD
  for Play.

### Scenes

```json
{ "id": "voice", "setup": "flows/reset.yaml", "flow": "flows/voice.yaml",
  "caption": "Say it. *It's logged.*", "localized": { "ru": { "caption": "Скажите — и готово." } },
  "ramps": [{ "label": "typing", "rate": 6 }, { "command": "waitForAnimationToEnd" }],
  "holds": [{ "label": "receipt", "afterMs": 1200 }],
  "tailHoldMs": 600, "still": "01-voice" }
```

- Exactly one source: `flow` (Maestro YAML, run **while** recording), `steps`
  (`tap`, `swipe`, `text`, `wait`, `openUrl`, `launch`, `terminate` — iOS
  tap/swipe/text need `idb`; prefer a flow), or `clip` (an existing mp4/mov —
  edit-only, no device).
- `setup` runs **before** the recorder starts (state prep is never filmed);
  the project-level `setup` runs once before the first scene. `env` (project and
  per scene) is passed to Maestro as `-e KEY=VALUE`.
- **One clip per scene** (`recordings/native/<id>.mp4`), so `--only voice`
  re-records just that scene. Make each scene self-contained with its `setup`.
- `still` saves a full-resolution device screenshot after the flow
  (`recordings/native/stills/<name>.png`) — the best source for screenshots.
- `inVideo: false` makes a **screenshot-only scene**: it is recorded (for its
  `still` or a `fromScene` frame) but left out of `store-video`, so the
  screenshot set can show screens the 15–30 s video has no time for.
- **Marks.** Maestro's per-command start/duration (its debug output) is put on
  the clip's clock in `generated/native-timeline.json`. Give a flow step a
  `label:` and the edit can address it:

  ```yaml
  - inputText:
      text: "two eggs on toast and a flat white"
      label: typing
  - assertVisible:
      id: "receipt"
      label: receipt
  ```

  `ramps`/`holds` take `label` (exact), `command` (a Maestro command type,
  every match) or explicit clip ms `fromMs`/`toMs`. A label that matches nothing
  fails the edit and lists the labels that were recorded.
- **Quiet clips are flagged.** `native-record` warns when a scene's steps last
  under 1 s or almost nothing moves while they run (a still, a bare tab
  switch), so you catch it before the edit. `inVideo: false` scenes are exempt.
- The clip is trimmed to the flow's own commands (Maestro's JVM/driver
  start-up and exit are cut) unless you set `trim: {startMs, endMs}`.

### The edit (`store-video`)

Store autoplay is **muted**, and search shows only the first seconds — so:

1. **No still frame longer than `video.maxStillMs` (default 700 ms) unless it
   is a hold.** Every motionless stretch past that (freezedetect on the clip) is
   ramped down to `stillKeepMs` (default 500 ms; 0 cuts it). Your `ramps` speed
   up known dead time that *moves* — typing, a spinner, a long scroll (default
   rate `video.rampRate` 2.5, capped at `video.maxRate` 3). A still that *is*
   the point (a camera lens on the meal, a scan landing) is not dead time:
   give it a hold, or freeze detection will squeeze it into a flash. `holds`, `tailHoldMs` and the end card are the only
   places a frame may stand still. Two motionless stretches split by a
   one-frame blip are merged only when both sides show the same screen (an
   instant cut to a new screen keeps its own still). The final file is
   re-checked the way a viewer sees it: a still the clip probe missed is mapped
   back to its source span, squeezed, and the edit is rendered again (at most
   twice); one that survives fails the run with its time range.
2. **Captions from text**, burned in (Chrome-rasterized; `*word*` = accent
   colour). A locale is a text swap: `localized.<lang>.caption` + `--lang`
   writes `<preset>.<lang>.mp4` from the **same clips**. Give the first scene a
   caption — the first frame must carry the message on its own.
3. **End card** (`endCard: {appName, icon, line, durationMs}`, default 2 s).
3b. **Viewer pacing** (see "Watch it as a viewer first"): every hold lasts
   at least `video.minHoldMs` (default 1500 ms), and every captioned scene runs
   at least 1.2 s + 0.3 s per caption word (never under 3 s). The run fails,
   naming the scene, rather than shipping a caption nobody can read.
4. **Silent stereo AAC** track (both stores expect audio; no voiceover needed).
5. **Layout** (`video.layout`): `fill` (the device video covers the canvas,
   caption on a plate over the app. `auto` picks it only for a scene **without**
   a caption, because a caption over a full-bleed app collides with the app's
   own header text), `band` (portrait: caption band on
   top, rounded device video below — e.g. iPhone footage into Play's 1080×1920),
   `side` (landscape: caption panel left, device right). `auto` picks.
6. **Duration**: the store window is enforced. Too short is always an error
   (the engine never pads with stills — add a scene or lengthen a hold); too
   long is an error unless `video.durationFit: "speed"` (all non-hold time
   speeds up by one factor; the factor is in the report). The fit refuses to
   push motion past `video.maxRate`: too much content for the window means
   drop a scene (`inVideo: false`), never rush it. Plan for about 5–6 s per
   captioned scene, so 3–4 scenes fill a 20–30 s preview and the rest go in
   the screenshots. `video.minSec` /
   `video.maxSec` narrow the store's window for your project (e.g. a 15–20 s
   cut of a 30 s slot); fitting and the final validation both use the
   narrower window.
7. **Cutting a scene**: by default a clip runs from just before the first
   recorded step to 600 ms after the last. `trim.endAfter: {label | command,
   afterMs?}` ends it `afterMs` after the last matching step instead — e.g. on
   the result card, before the flow taps Log and tidies up — and, unlike raw
   `trim.startMs/endMs`, it still cuts in the right place after a re-record.

| Preset | Size | Rules enforced |
|---|---|---|
| `app-store-preview` | 886×1920 | 15–30 s, 30 fps CFR, H.264 High ≤ 4.0, yuv420p, stereo AAC 44.1/48 kHz, ≤ 500 MB (iPhone 6.9"/6.7" slot) |
| `app-store-preview-landscape` | 1920×886 | same |
| `play-promo-portrait` | 1080×1920 | 30 fps H.264 + stereo AAC; < 30 s or > 2 min is a warning (Google's recommendation) — upload to YouTube, paste the URL in Play Console |
| `play-promo-landscape` | 1920×1080 | same |

Outputs per preset: the video, `<file>.poster.png` (opaque, exact size) and
`<file>.report.json` (spec facts, every scene's segments with their rates, the
hold windows, `posterTimeCode` in ASC's `HH:MM:SS:FF` — set it as the preview's
poster frame; `video.posterAtMs`, default 0).

### Screenshots (`store-screenshots`)

```json
"screenshots": {
  "presets": ["ios-6.9", "play-phone"],
  "shots": [
    { "id": "voice", "still": "01-voice", "headline": "Say it. *Logged.*", "zoom": 0.95, "bleed": "bottom" },
    { "id": "photo", "fromScene": { "scene": "photo", "atMs": 4200 }, "headline": "Snap a plate" }
  ],
  "featureGraphic": { "headline": "Log food by *voice*", "still": "01-voice" }
},
"brand": { "background": "#0d1b2a", "text": "#fff", "accent": "#7ee08a", "font": "Inter", "fontFile": "brand/Inter.ttf" }
```

- Source per shot: `still` (best), `frame` (any png/jpg) or `fromScene` (a
  frame from a clip: `{scene, atMs}` in raw clip ms, or `{scene, label |
  command, afterMs?}` — `afterMs` after that recorded step ends, which still
  lands on the same moment after a re-record).
- `zoom` = device width / canvas width (default 0.92; > 1 bleeds off both
  sides); `bleed` `bottom` | `top` | `none`; `cropTop` drops the status bar;
  `device` `iphone` | `android` | `tablet` | `none`.
- **Readable at search size**: the report flags a screen under 70% of the
  canvas width and a headline over 5 words. The first three shots are all a
  search result shows — make them tell the story.
- Presets: `ios-6.9` 1320×2868, `ios-6.5` 1242×2688, `ipad-13` 2064×2752,
  `play-phone` 1080×1920, `play-tablet` 1600×2560; `featureGraphic` →
  `play-feature-graphic` 1024×500. Every file is checked: exact size, opaque
  24-bit RGB (stores reject alpha), byte cap, Play's 2:1 aspect rule.
- `brand.fontFile` embeds a font so any script renders the same; `localized`
  + `--lang` swaps headlines/subheads.

### Resource etiquette

Simulators, emulators and x264 at store bitrates are heavy. Record on an
already-booted device, never boot more than one, and shut down what you
booted (`--boot` does). On a shared machine, run `native-record` /
`store-video` behind whatever heavy-job lock the machine uses.

### Not (yet) covered

- Narrated native demos: the `voice → compose` pipeline still records browser
  takes only; native clips feed `store-video`, which is muted by design.
- Physical devices: simulators/emulators only.
- System surfaces Maestro can't drive reliably: the share sheet, real
  notifications, the Lock Screen. Don't plan a scene around them; show the app
  state before and after instead.
