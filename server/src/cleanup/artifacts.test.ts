import { check } from "../processes/check.ts";

check("C1/C4 仅清理到期任务的构建产物，记录释放字节数并保留链接目标", "space",
  ["TestArtifactCleanup", "TestBranchCleanup"]);
