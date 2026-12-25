import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const preload = pathToFileURL(path.resolve(import.meta.dirname, "../scripts/test-timeout.mjs")).href;

test("a child process that never exits fails its own test instead of holding the run", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mu-test-timeout-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "stuck.test.mjs");
  fs.writeFileSync(file, `import { execFileSync, spawn } from "node:child_process";
import { test } from "node:test";
const forever = ["-e", "setInterval(() => {}, 1000)"];
test("stuck sync", () => { execFileSync(process.execPath, forever); });
test("stuck async", () => new Promise((ok, no) => spawn(process.execPath, forever).on("exit", (code, signal) => signal ? no(new Error(signal)) : ok())));
test("after", () => {});
`);
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", "--import", preload, file], { encoding: "utf8", timeout: 30_000, env: { ...env, MOTION_USE_TEST_CHILD_TIMEOUT: "1000" } });
  assert.equal(r.error, undefined, "the run ends by itself");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /not ok \d+ - stuck sync/);
  assert.match(r.stdout, /ETIMEDOUT/);
  assert.match(r.stdout, /not ok \d+ - stuck async/);
  assert.match(r.stdout, /\nok \d+ - after/);
});
