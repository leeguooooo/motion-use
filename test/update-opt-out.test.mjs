import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const VARS = ["CI", "MOTION_USE_NO_UPDATE_CHECK", "USE_NO_UPDATE_CHECK", "USE_NO_AUTOUPDATE"];

test("each opt-out variable silences the new-version notice", () => {
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), "motion-update-"));
  try {
    // A fresh cache naming a newer release: the notice prints without a network call.
    fs.mkdirSync(path.join(cache, "motion-use"));
    fs.writeFileSync(path.join(cache, "motion-use", "update-check.json"),
      JSON.stringify({ checked_at: Math.floor(Date.now() / 1000), latest: "99.0.0" }));
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !VARS.includes(k)));
    const notice = (extra) => spawnSync(process.execPath,
      ["--input-type=module", "-e", 'import { maybeNotify } from "./src/update.mjs"; await maybeNotify("0.1.0");'],
      { cwd: path.join(import.meta.dirname, ".."), encoding: "utf8", env: { ...clean, XDG_CACHE_HOME: cache, ...extra } }).stderr;
    assert.match(notice({}), /motion-use 99\.0\.0 is available/);
    for (const name of VARS) assert.equal(notice({ [name]: "1" }), "", name);
  } finally {
    fs.rmSync(cache, { recursive: true, force: true });
  }
});
