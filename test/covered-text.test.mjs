import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyCovers, collisionRuns, probeText, readingRuns } from "../src/text-probe.mjs";
import { buildFilm, checkFilm } from "../src/film.mjs";
import { findRenderer } from "../src/native.mjs";
import { runHyperframes } from "../src/hf.mjs";

const native = findRenderer();
const chrome = async () => {
  const r = await runHyperframes(["browser", "path"], {});
  const p = r.out.trim().split("\n").pop();
  return r.code === 0 && p && fs.existsSync(p);
};
// Two screens of a portrait film, letters set one by one (issue #142). `screen` draws one: its own
// ground, then two lines in the same places.
const SCREENS = `
  const lines = [["你把那封信放在桌上", "没有写名字"], ["凌晨四点她读完了它", "又从头看起"]];
  const words = (c, v, two, x = 90) => { c.font = '700 84px "Film Sans"'; c.textAlign = "left"; c.textBaseline = "middle"; c.fillStyle = "#1b1a17"; two.forEach((s, row) => [...s].forEach((ch, i) => c.fillText(ch, x + i * 88, 760 + row * 130))); };
  const screen = (c, v, i) => { c.fillStyle = i ? "#e9eef0" : "#f3ede2"; c.fillRect(0, 0, v.width, v.height); words(c, v, lines[i]); };
  const slide = (t) => { const p = Math.max(0, Math.min(1, (t - 2) / 0.45)); return 1 - (1 - p) ** 3; };
`;
async function probe(t, draw, { assets, setup = "" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mu-cover-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "composition"));
  for (const [name, svg] of Object.entries(assets ?? {})) fs.writeFileSync(path.join(dir, name + ".svg"), svg);
  const film = { version: 1, kind: "film", name: "cover", duration: 5, languages: ["zh"], formats: ["vertical"], composition: "composition/draw.js" };
  if (assets) film.assets = Object.fromEntries(Object.keys(assets).map((k) => [k, k + ".svg"]));
  fs.writeFileSync(path.join(dir, "film.json"), JSON.stringify(film));
  fs.writeFileSync(path.join(dir, "composition/draw.js"), `${SCREENS}\n${setup}\nwindow.drawFrame = (c, t, f, v, M) => { ${draw} };`);
  const checked = checkFilm(dir, {});
  assert.equal(checked.ok, true, JSON.stringify(checked.report));
  const proj = await buildFilm(checked.film, "zh", "vertical", path.join(dir, "build"));
  const r = await probeText(proj.dir, proj.total, { native: native.missing ? null : native });
  assert.equal(r.skipped, undefined, r.skipped);
  return r.runs.filter((x) => x.kind === "collision" || x.kind === "reading");
}
const real = (name, fn) =>
  test(name, { timeout: 180000 }, async (t) => {
    if (native.missing && !(await chrome())) return t.skip("no renderer");
    await fn(t);
  });

const moves = {
  "slides up": "c.translate(0, v.height * (1 - p)); screen(c, v, 1);",
  "slides in from the side": "c.translate(v.width * (1 - p), 0); screen(c, v, 1);",
  "is a picture": "c.translate(0, v.height * (1 - p)); c.drawImage(filmAssets.page, 0, 0, v.width, v.height); words(c, v, lines[1]);",
};
for (const [how, move] of Object.entries(moves))
  real(`#142 a new screen that ${how} over the old one: no overlap, no short reading time`, async (t) => {
    const assets = { page: '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><rect width="1080" height="1920" fill="#dfe6da"/></svg>' };
    assert.deepEqual(await probe(t, `const p = slide(t); screen(c, v, 0); if (p > 0) { c.save(); ${move} c.restore(); }`, { assets }), []);
  });

real("#142 a straight wipe: only the uncovered part of each screen counts", async (t) => {
  assert.deepEqual(await probe(t, 'M.transition(c, t, 2, 0.45, "wipe", () => screen(c, v, 0), () => screen(c, v, 1));'), []);
});

real("#142 lines really drawn over each other are still reported: on the new screen, under see-through pictures and under a grade", async (t) => {
  const glass = { page: '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920"><rect width="1080" height="1920" fill="#dfe6da" fill-opacity="0.3"/></svg>' };
  const both = (runs, why) => assert.ok(runs.some((r) => r.kind === "collision" && r.to - r.from > 1), `${why}: ${JSON.stringify(runs)}`);
  both(await probe(t, "const p = slide(t); screen(c, v, 0); if (p > 0) { c.save(); c.translate(0, v.height * (1 - p)); screen(c, v, 1); words(c, v, lines[0], 110); c.restore(); }"), "new screen");
  both(await probe(t, "screen(c, v, 0); c.drawImage(filmAssets.page, 0, 0, v.width, v.height); words(c, v, lines[1]);", { assets: glass }), "glass");
  // a copy of the frame put back over itself, and a gradient that is clear in the middle
  both(await probe(t, "screen(c, v, 0); words(c, v, lines[1]); copy.width = c.canvas.width; copy.height = c.canvas.height; copy.getContext('2d').drawImage(c.canvas, 0, 0); c.drawImage(copy, 0, 0); M.vignette(c, { amount: 1 });", { setup: "const copy = document.createElement('canvas');" }), "grade");
});

test("covers: a card passing over a line hides it from overlap but does not restart its reading clock", () => {
  const line = (order = 0) => ({ text: "Two things, one gap.", x0: 100, y0: 100, x1: 500, y1: 160, alpha: 1, order });
  const at = (f) => Array.from({ length: 31 }, (_, i) => ({ t: +(i * 0.1).toFixed(1), ...f(i / 10) }));
  const card = { x0: 80, y0: 80, x1: 520, y1: 180, order: 1 };
  const passing = (screen) => applyCovers(at((t) => ({ boxes: t < 2.8 ? [line()] : [], covers: t >= 1 && t < 1.5 ? [{ ...card, screen }] : [] })));
  assert.deepEqual(readingRuns(passing(false)), []);
  assert.equal(readingRuns(passing(true)).length, 2, "a whole screen in between does end the line");
  const half = applyCovers([{ t: 0, boxes: [line(), { ...line(2), text: "Another line" }], covers: [{ ...card, x1: 300 }] }, { t: 0.1, boxes: [] }]);
  assert.equal(half[0].boxes[0].shown, 0.5);
  assert.equal(collisionRuns(half)[0].overlap, 0.5, "the half in sight still collides");
});
