import { check } from "./check.ts";

check("C1 持久化任务号、PID、父 PID 和命令，退出时只注销对应进程", "processes", ["TestRegistry"]);
