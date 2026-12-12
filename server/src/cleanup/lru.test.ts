import { check } from "../processes/check.ts";

check("C2–C5 临时大文件验证 LRU 顺序、使用中保护、释放字节和默认容量", "space",
  ["TestDependencyLRU", "TestDependencyInUse", "TestDependencyDefault", "TestDependencyPrepare"]);
