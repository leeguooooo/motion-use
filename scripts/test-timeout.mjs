// Loaded with --import by the test commands. Most tests wait on a synchronous child process, where
// node's own --test-timeout cannot fire: one ffmpeg that never exits would hold the whole run.
// Every child without its own timeout gets one here, so the test that started it fails by name.
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

const timeout = Number(process.env.MOTION_USE_TEST_CHILD_TIMEOUT) || 180_000;

for (const name of ["spawn", "spawnSync", "execFile", "execFileSync"]) {
  const original = childProcess[name];
  childProcess[name] = function (file, ...rest) {
    const args = Array.isArray(rest[0]) ? rest.shift() : [];
    const options = rest[0] && typeof rest[0] === "object" ? rest.shift() : {};
    return original.call(this, file, args, { ...options, timeout: options.timeout ?? timeout, killSignal: options.killSignal ?? "SIGKILL" }, ...rest);
  };
}
syncBuiltinESMExports();
