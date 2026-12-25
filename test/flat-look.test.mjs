import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { describeText, probeText } from "../src/text-probe.mjs";
import { buildFilm, checkFilm, initFilm } from "../src/film.mjs";
import { findRenderer } from "../src/native.mjs";
import { runHyperframes } from "../src/hf.mjs";

const native = findRenderer();
const chrome = async () => {
  const r = await runHyperframes(["browser", "path"], {});
  const p = r.out.trim().split("\n").pop();
  return r.code === 0 && p && fs.existsSync(p);
};
// Rounded cards, a circle, a rule and a title: what the rejected first cut was made of.
const BLOCKS = `c.fillStyle = "#151515"; c.fillRect(0, 0, v.width, v.height); M.round(c, 200, 200, 600, 300, 40, "#222222");
  c.beginPath(); c.arc(900, 900, 60, 0, 7); c.fill(); M.line(c, 200, 700, 800, 700, "#ff8a3d"); M.text(c, "写给你的一封信", 240, 350, 64, "#ffffff");`;

test("#141 a film of blocks and text gets one note; pictures and hand-drawn lines do not", { timeout: 180000 }, async (t) => {
  if (native.missing && !(await chrome())) return t.skip("no renderer");
  const check = async (draw, { ranges = null, setup = "" } = {}) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mu-flat-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    initFilm({ length: 1 }, dir);
    const file = path.join(dir, "film.json");
    fs.writeFileSync(path.join(dir, "art.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><circle cx="20" cy="20" r="18" fill="#c44"/></svg>');
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), assets: { art: "art.svg" } }));
    fs.writeFileSync(path.join(dir, "composition/draw.js"), `${setup}\nwindow.drawFrame = (c, t, f, v, M) => { ${draw} };`);
    const checked = checkFilm(dir, {});
    assert.equal(checked.ok, true, JSON.stringify(checked.report));
    const proj = await buildFilm(checked.film, "zh", "landscape", path.join(dir, "build"));
    const r = await probeText(proj.dir, proj.total, { native: native.missing ? null : native, ranges });
    assert.equal(r.skipped, undefined, r.skipped);
    return r;
  };
  const flat = await check(BLOCKS);
  assert.equal(flat.flat, true);
  assert.match(describeText({ ...flat, runs: [] })[0], /only coloured blocks and text/);
  assert.equal((await check(`M.paper(c); ${BLOCKS} M.grain(c, t);`)).flat, true, "paper grain is still not a picture");
  // blocks collected on a canvas of the film's own
  assert.equal((await check(`const g = own.getContext("2d"); g.fillStyle = "#334455"; g.fillRect(0, 0, 300, 150); ${BLOCKS} c.drawImage(own, 0, 0);`, { setup: 'const own = document.createElement("canvas");' })).flat, true);

  assert.equal((await check(`${BLOCKS} c.drawImage(filmAssets.art, 900, 200);`)).flat, undefined, "an illustration");
  assert.equal((await check(`${BLOCKS} const g = own.getContext("2d"); g.drawImage(filmAssets.art, 0, 0); c.drawImage(own, 900, 200);`, { setup: 'const own = document.createElement("canvas");' })).flat, undefined, "an illustration by way of a canvas");
  assert.equal((await check(`${BLOCKS} if (t > 0.8) M.rough(c, [[200, 600], [240, 600]], { color: "#cc3322" });`)).flat, undefined, "a red pencil mark, late in the film");
  assert.equal((await check(`${BLOCKS} c.beginPath(); c.moveTo(900, 300); c.bezierCurveTo(950, 200, 1050, 400, 1100, 300); c.stroke();`)).flat, undefined, "a drawn curve");
  assert.equal((await check(BLOCKS, { ranges: [[0, 0.5]] })).flat, undefined, "part of a film is not judged");
  assert.equal((await check('c.fillStyle = "#f3ede2"; c.fillRect(0, 0, v.width, v.height);')).flat, undefined, "no text, no note");
});

test("#141 the starter drawing has a light ground and says to settle the look first", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mu-starter-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const draw = fs.readFileSync(initFilm({}, dir).composition, "utf8");
  const [r, g, b] = /fillStyle = "#(..)(..)(..)"/.exec(draw).slice(1).map((x) => parseInt(x, 16));
  assert.ok(Math.min(r, g, b) > 200, draw);
  assert.match(draw, /Settle the look first/);
});
