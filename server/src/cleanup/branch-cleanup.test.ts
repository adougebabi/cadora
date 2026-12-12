// Run with node server/src/cleanup/branch-cleanup.test.ts.
// Each Go subtest uses a fresh SQLite store, temporary Git repo, bare cache and linked worktree.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const dir = mkdtempSync(join(tmpdir(), "branch-cleanup-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const output = join(dir, "events.jsonl");
const fd = openSync(output, "w");
const result = spawnSync("go", [
  "test", "-json", "-count=1", "-run", "^(TestBranchCleanup|TestWorktreesCleanedAfterReworks)$", "./internal/space",
], { cwd: new URL("../../../", import.meta.url), stdio: ["ignore", fd, "inherit"] });
closeSync(fd);
if (result.error) throw result.error;
const events = readFileSync(output, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));

for (const [scenario, description] of [
  ["TestWorktreesCleanedAfterReworks", "C1 返工两次后通过心跳清理已合并任务的所有工作目录和分支"],
  ["TestBranchCleanup/done-0", "C1/C4 合并后清理，开发、待验收和待合并期间保留"],
  ["TestBranchCleanup/failed-2", "C2/C5 失败满配置的两天后清理，先记录任务号、路径和原因"],
  ["TestBranchCleanup/canceled-3", "C2/C3 缺少配置时从取消起保留三天"],
  ["TestBranchCleanup/canceled-0", "C2 显式配置零天时取消后立即清理"],
]) {
  test(description, () => {
    assert.ok(result.status === 0 && events.some(event => event.Test === scenario && event.Action === "pass"),
      events.map(event => event.Output).join(""));
  });
}
