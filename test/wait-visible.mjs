// Issue #113 — waiting on and asserting against a visible element: the wait
// returns once the element is visible even if Playwright's waitFor lags, and
// assert reads the match that is on screen, not a hidden copy ahead of it.
//
//   npm run test:wait-visible        (needs system Chrome + ffmpeg on PATH)
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { untilVisible } from "../src/player.ts";
import { Project } from "../src/project.ts";
import { record } from "../src/recorder.ts";

const TMP = mkdtempSync(join(tmpdir(), "aidemo-wait-"));
after(() => rmSync(TMP, { recursive: true, force: true }));

test("untilVisible returns on isVisible() while waitFor lags", async () => {
  const lagging = { waitFor: () => new Promise((r) => setTimeout(r, 3000)), isVisible: async () => true };
  const t0 = Date.now();
  await untilVisible(lagging, 3000);
  assert.ok(Date.now() - t0 < 1000);
});

test("untilVisible still fails with waitFor's timeout when nothing shows", async () => {
  const hidden = {
    waitFor: () => new Promise((_, no) => setTimeout(() => no(new Error("Timeout 200ms exceeded")), 200)),
    isVisible: async () => false,
  };
  await assert.rejects(untilVisible(hidden, 200), /Timeout 200ms/);
});

test("assert reads the visible match, not a hidden copy before it", async () => {
  const project = new Project(join(TMP, "assert"));
  mkdirSync(dirname(project.storyboardPath), { recursive: true });
  const url = "data:text/html,<h1 class='t' style='display:none'>template</h1><h1 class='t'>Ada</h1>";
  writeFileSync(
    project.storyboardPath,
    JSON.stringify({
      title: "Assert",
      video: { width: 640, height: 360 },
      scenes: [
        {
          id: "a",
          narration: "A.",
          actions: [{ op: "goto", url }, { op: "assert", target: { selector: ".t" }, textMatches: "^Ada$", timeoutMs: 9000 }],
        },
      ],
    })
  );
  await record(project, await project.loadStoryboard(), { headed: false, fresh: true });
});
