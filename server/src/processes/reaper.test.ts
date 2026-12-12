import { check } from "./check.ts";

check("C2–C5 sleep 进程树、TERM/KILL 日志、待验收保护、其他任务隔离和重复回收", "processes", ["TestReaper", "TestOrphan", "TestStalePID"]);
check("C1–C3 开发引擎遗留子进程在待合并时保留，终态心跳回收且不等待目录保留期", "space",
  ["TestBranchCleanup", "TestWorktreesCleanedAfterReworks"]);
