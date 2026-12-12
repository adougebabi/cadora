import { check } from "../processes/check.ts";

check("C1–C5 定时巡检五个任务，跳过开发与待验收产物，到期清理并由执行 bot 汇报，空轮次静默", "space",
  ["TestPatrol", "TestPatrolInterval"]);
