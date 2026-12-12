// Exercise the production Go implementation with real processes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

export function check(description, pkg, names) {
  test(description, t => {
    const dir = mkdtempSync(join(tmpdir(), "process-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const output = join(dir, "output");
    const fd = openSync(output, "w");
    const env = { ...process.env };
    if (!env.GOCACHE && process.platform === "linux") {
      env.GOCACHE = join(tmpdir(), `cadora-go-build-${process.getuid()}`);
    }
    const result = spawnSync("go", [
      "test", "-count=1", "-v", "-run", `^(${names.join("|")})$`, "./internal/" + pkg,
    ], { cwd: new URL("../../../", import.meta.url), env, stdio: ["ignore", fd, fd] });
    closeSync(fd);
    const log = readFileSync(output, "utf8");
    if (result.error) throw result.error;
    assert.equal(result.status, 0, log);
    for (const name of names) assert.ok(log.includes("--- PASS: " + name + " "), log);
  });
}
