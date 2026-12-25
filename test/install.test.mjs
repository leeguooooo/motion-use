import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const INSTALL = path.resolve(import.meta.dirname, "..", "install.sh");

/** A sandbox with a tiny release archive and an `npm` that does nothing; no network, no real home. */
function sandbox(t, { home = "share/motion use's" } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mu-install-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const src = path.join(dir, "src", "motion-use"),
    stubs = path.join(dir, "stubs");
  fs.mkdirSync(path.join(src, "bin"), { recursive: true });
  fs.mkdirSync(stubs);
  fs.writeFileSync(path.join(src, "package.json"), '{"name":"motion-use","version":"9.9.9"}');
  fs.writeFileSync(path.join(src, "bin", "motion-use.mjs"), 'console.log("9.9.9", ...process.argv.slice(2));\n');
  fs.writeFileSync(path.join(stubs, "npm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const archive = path.join(dir, "motion-use.tar.gz");
  execFileSync("tar", ["-czf", archive, "-C", path.join(dir, "src"), "motion-use"]);
  fs.writeFileSync(archive + ".sha256", crypto.createHash("sha256").update(fs.readFileSync(archive)).digest("hex") + "\n");
  const env = { PATH: `${stubs}:${process.env.PATH}`, HOME: dir, MOTION_USE_ARCHIVE: archive, MOTION_USE_NATIVE: "0", MOTION_USE_SKILL: "0" };
  const root = home ? path.join(dir, home) : path.join(dir, ".local/share/motion-use");
  if (home) env.MOTION_USE_HOME = root;
  const launcher = path.join(dir, ".local/bin/motion-use");
  return {
    root, stubs, versions: path.join(root, "versions"),
    install: () => spawnSync("sh", [INSTALL], { encoding: "utf8", env }),
    run: (...a) => spawnSync(launcher, a, { encoding: "utf8", env }),
  };
}

test("#143 the launcher says how to reinstall when the installed files are gone, and that reinstall works", (t) => {
  for (const home of [null, "share/motion use's"]) {
    const s = sandbox(t, { home });
    const first = s.install();
    assert.equal(first.status, 0, first.stderr);
    assert.equal(s.run("--version", "a b").stdout, "9.9.9 --version a b\n");
    fs.rmSync(s.versions, { recursive: true });
    const gone = s.run("--version");
    assert.equal(gone.status, 1);
    assert.equal(gone.stdout, "");
    assert.match(gone.stderr, /installed files are missing/);
    assert.match(gone.stderr, /curl -fsSL https:\/\/raw\.githubusercontent\.com\/leeguooooo\/motion-use\/main\/install\.sh \| /);
    assert.doesNotMatch(gone.stderr, /MODULE_NOT_FOUND|node:internal/);
    // a custom install folder is part of the command, quoted for the shell
    if (home) {
      const set = /\| (MOTION_USE_HOME=.*) sh$/m.exec(gone.stderr)[1];
      assert.equal(execFileSync("sh", ["-c", `${set}; printf %s "$MOTION_USE_HOME"`], { encoding: "utf8" }), s.root);
    } else assert.match(gone.stderr, /install\.sh \| sh$/m);
    // versions/ is gone but `current` still points into it
    const again = s.install();
    assert.equal(again.status, 0, again.stderr);
    assert.equal(s.run("--version").stdout, "9.9.9 --version\n");
  }
});

test("#143 a reinstall that fails half way leaves the installed version working", (t) => {
  const s = sandbox(t);
  assert.equal(s.install().status, 0);
  // the disk fills up as the new version is moved into place
  fs.writeFileSync(path.join(s.stubs, "mv"), '#!/bin/sh\ncase "$1" in */.stage.*) echo "mv: no space" >&2; exit 1 ;; esac\nexec /bin/mv "$@"\n', { mode: 0o755 });
  assert.notEqual(s.install().status, 0);
  assert.equal(s.run("--version").stdout, "9.9.9 --version\n");
  assert.deepEqual(fs.readdirSync(s.versions), ["9.9.9"], "no staging folders left behind");
});
