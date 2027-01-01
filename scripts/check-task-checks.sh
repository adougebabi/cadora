#!/bin/sh
# 校验任务验收检查命令是否符合 rule/check-writing 与 rule/check-self-verify：
#   1) 预览/服务地址参数：按参数用途解析，允许 $BASE_URL 及 $BASE_URL_* 前缀变量；禁止裸 URL/无协议主机端口，禁止位置参数形式的 git 基线
#   2) 失败传播：合并续行后校验，禁止 exit $? 与 || true / || printf / || echo / || exit 0 掩盖失败（字面量打印不误报）
#   3) 专属脚本路径：e2e/regression 下的脚本必须匹配 t<任务号>-*.mjs（禁止目录整体循环或关键词匹配，传入任务号时校验归属）
#   4) 目标分支文件存在性：以目标分支树上的文件为准校验引用文件是否存在
#
# 用法：sh scripts/check-task-checks.sh [target-ref] [task-id | --task <id>]
set -eu

raw_target=""
cli_task=""
while [ $# -gt 0 ]; do
  case "$1" in
    --task)
      shift
      [ $# -gt 0 ] && { cli_task=$1; shift; }
      ;;
    --task=*)
      cli_task=${1#--task=}
      shift
      ;;
    -*)
      shift
      ;;
    *)
      if [ -z "$raw_target" ]; then
        raw_target=$1
      elif [ -z "$cli_task" ]; then
        cli_task=$1
      fi
      shift
      ;;
  esac
done

if [ -n "$raw_target" ]; then
  # 容忍规则文本中拼入的说明后缀（如 "origin/dev（待建：...）"），取第一个像分支名的词
  target=$(printf '%s' "$raw_target" | sed -E 's/[[:space:]（(].*$//')
elif [ -n "${GITHUB_BASE_REF:-}" ]; then
  target=origin/$GITHUB_BASE_REF
else
  target=origin/dev
fi

root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$root"

target_valid=0
if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  if git rev-parse -q --verify "$target^{commit}" >/dev/null 2>&1; then
    target_valid=1
  elif [ -n "$raw_target" ]; then
    echo "检查脚本校验没法运行：找不到目标分支 $target。" >&2
    exit 2
  fi
fi

exec python3 - "$target" "$target_valid" "$cli_task" <<'PY'
import json
import os
import re
import shlex
import subprocess
import sys
from pathlib import Path

try:
    import yaml
except ImportError:
    yaml = None

target = sys.argv[1] if len(sys.argv) > 1 else "origin/dev"
target_valid = sys.argv[2] == "1" if len(sys.argv) > 2 else False
raw_cli_task = sys.argv[3] if len(sys.argv) > 3 else ""

cli_task_num = None
if raw_cli_task:
    m = re.search(r"([0-9]+)", raw_cli_task)
    if m:
        cli_task_num = m.group(1)


def load_target_files():
    if not target_valid:
        return None
    try:
        out = subprocess.check_output(
            ["git", "-c", "core.quotepath=false", "ls-tree", "-r", "--name-only", target],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=10,
        )
        return {line.strip() for line in out.splitlines() if line.strip()}
    except Exception:
        return None


target_files = load_target_files()


def collect_source_files():
    cadora = Path(".cadora")
    if not cadora.is_dir():
        return []

    seen = set()
    files = []

    def add(p: Path):
        if p.is_file():
            s = p.as_posix()
            if s not in seen:
                seen.add(s)
                files.append(p)

    recipes_dir = cadora / "recipes"
    if recipes_dir.is_dir():
        for ext in ("*.yaml", "*.yml", "*.json"):
            for p in sorted(recipes_dir.glob(ext)):
                add(p)

    for sub in ("tasks", "checks"):
        d = cadora / sub
        if d.is_dir():
            for ext in ("*.yaml", "*.yml", "*.json"):
                for p in sorted(d.rglob(ext)):
                    add(p)

    for pat in (
        "tasks.yaml", "tasks.yml", "tasks.json",
        "checks.yaml", "checks.yml", "checks.json",
        "task-checks.yaml", "task-checks.yml", "task-checks.json",
        "task_checks.yaml", "task_checks.yml", "task_checks.json",
        "T-*.yaml", "T-*.yml", "T-*.json",
        "task-*.yaml", "task-*.yml", "task-*.json",
    ):
        for p in sorted(cadora.glob(pat)):
            add(p)

    return files


def find_json_line(raw_lines, needle, cursor):
    if not needle:
        return cursor[0] + 1
    first_line = needle.splitlines()[0]
    escaped = json.dumps(first_line, ensure_ascii=False)[1:-1]
    for idx in range(cursor[0], len(raw_lines)):
        if first_line in raw_lines[idx] or escaped in raw_lines[idx]:
            cursor[0] = idx + 1
            return idx + 1
    for idx in range(0, len(raw_lines)):
        if first_line in raw_lines[idx] or escaped in raw_lines[idx]:
            return idx + 1
    return 1


def extract_from_json(path: Path):
    entries = []
    try:
        text = path.read_text(encoding="utf-8")
        data = json.loads(text)
    except Exception:
        return entries

    raw_lines = text.splitlines()
    cursor = [0]

    def walk(node, hint_id="check"):
        if isinstance(node, dict):
            item_id = str(node.get("id") or node.get("name") or node.get("task_id") or hint_id)
            for key in ("run", "command", "cmd", "check"):
                val = node.get(key)
                if isinstance(val, str) and val.strip():
                    ln = find_json_line(raw_lines, val, cursor)
                    entries.append((path.as_posix(), ln, item_id, val))
            for key in ("checks", "criteria", "tasks"):
                sub = node.get(key)
                if isinstance(sub, list):
                    for idx, elem in enumerate(sub):
                        if isinstance(elem, str) and elem.strip():
                            ln = find_json_line(raw_lines, elem, cursor)
                            entries.append((path.as_posix(), ln, f"{key}[{idx}]", elem))
                        else:
                            walk(elem, item_id)
                elif isinstance(sub, dict):
                    walk(sub, item_id)
        elif isinstance(node, list):
            for idx, elem in enumerate(node):
                walk(elem, f"{hint_id}[{idx}]")

    walk(data, path.stem)
    return entries


def extract_from_yaml(path: Path):
    entries = []
    if yaml is None:
        return entries
    try:
        text = path.read_text(encoding="utf-8")
        doc = yaml.compose(text)
    except Exception:
        return entries
    if doc is None:
        return entries

    is_recipe = path.parts[:2] == (".cadora", "recipes")

    def map_items(mapping_node):
        res = {}
        if isinstance(mapping_node, yaml.MappingNode):
            for k, v in mapping_node.value:
                if isinstance(k, yaml.ScalarNode):
                    res[k.value] = v
        return res

    def walk_task_node(node, hint_id="check"):
        if isinstance(node, yaml.MappingNode):
            m = map_items(node)
            item_id = hint_id
            for id_key in ("id", "name", "task_id"):
                if id_key in m and isinstance(m[id_key], yaml.ScalarNode):
                    item_id = m[id_key].value
                    break
            for key in ("run", "command", "cmd", "check"):
                v = m.get(key)
                if isinstance(v, yaml.ScalarNode) and isinstance(v.value, str) and v.value.strip():
                    entries.append((path.as_posix(), v.start_mark.line + 1, item_id, v.value))
            for key in ("checks", "criteria", "tasks"):
                sub = m.get(key)
                if isinstance(sub, yaml.SequenceNode):
                    for idx, elem in enumerate(sub.value):
                        if isinstance(elem, yaml.ScalarNode) and isinstance(elem.value, str) and elem.value.strip():
                            entries.append((path.as_posix(), elem.start_mark.line + 1, f"{key}[{idx}]", elem.value))
                        else:
                            walk_task_node(elem, item_id)
                elif isinstance(sub, yaml.MappingNode):
                    walk_task_node(sub, item_id)
        elif isinstance(node, yaml.SequenceNode):
            for idx, elem in enumerate(node.value):
                walk_task_node(elem, f"{hint_id}[{idx}]")

    if is_recipe:
        if isinstance(doc, yaml.MappingNode):
            m = map_items(doc)
            checks_node = m.get("checks")
            if isinstance(checks_node, yaml.SequenceNode):
                for idx, item in enumerate(checks_node.value):
                    if isinstance(item, yaml.MappingNode):
                        im = map_items(item)
                        cid = im["id"].value if "id" in im and isinstance(im["id"], yaml.ScalarNode) else f"checks[{idx}]"
                        rn = im.get("run")
                        if isinstance(rn, yaml.ScalarNode) and isinstance(rn.value, str) and rn.value.strip():
                            entries.append((path.as_posix(), rn.start_mark.line + 1, cid, rn.value))
    else:
        walk_task_node(doc, path.stem)

    return entries


def strip_shell_comments_and_join(cmd: str) -> str:
    lines = []
    for line in cmd.splitlines():
        if line.lstrip().startswith("#"):
            continue
        lines.append(line)
    joined = "\n".join(lines)
    # 合并 Shell 反斜杠续行
    return re.sub(r"\\\r?\n", " ", joined)


def split_statements(cmd: str):
    """按语句分隔符（; / 换行）拆分为逻辑语句，保留 && / || 关系。"""
    out = []
    buf = []
    in_sq = False
    in_dq = False
    i = 0
    while i < len(cmd):
        ch = cmd[i]
        if ch == "\\" and not in_sq and i + 1 < len(cmd):
            buf.append(cmd[i:i + 2])
            i += 2
            continue
        if ch == "'" and not in_dq:
            in_sq = not in_sq
            buf.append(ch)
        elif ch == '"' and not in_sq:
            in_dq = not in_dq
            buf.append(ch)
        elif not in_sq and not in_dq and ch in (";", "\n"):
            s = "".join(buf).strip()
            if s:
                out.append(s)
            buf = []
        else:
            buf.append(ch)
        i += 1
    s = "".join(buf).strip()
    if s:
        out.append(s)
    return out


def split_pipeline_segments(cmd: str):
    """按 && / || / ; / | / 换行 拆分为单独命令段，保留前导操作符。"""
    out = []
    buf = []
    op = ""
    in_sq = False
    in_dq = False
    i = 0
    while i < len(cmd):
        ch = cmd[i]
        if ch == "\\" and not in_sq and i + 1 < len(cmd):
            buf.append(cmd[i:i + 2])
            i += 2
            continue
        if ch == "'" and not in_dq:
            in_sq = not in_sq
            buf.append(ch)
        elif ch == '"' and not in_sq:
            in_dq = not in_dq
            buf.append(ch)
        elif not in_sq and not in_dq:
            two = cmd[i:i + 2]
            if two in ("&&", "||"):
                s = "".join(buf).strip()
                if s:
                    out.append((op, s))
                op = two
                buf = []
                i += 2
                continue
            if ch in (";", "|", "\n"):
                s = "".join(buf).strip()
                if s:
                    out.append((op, s))
                op = ch
                buf = []
                i += 1
                continue
            buf.append(ch)
        else:
            buf.append(ch)
        i += 1
    s = "".join(buf).strip()
    if s:
        out.append((op, s))
    return out


def tokenize_with_quotes(seg: str):
    """用 shlex 分词；若失败则回退到空白分割。"""
    try:
        return shlex.split(seg, posix=True)
    except ValueError:
        return seg.split()


def is_allowed_base_url_var(val: str) -> bool:
    return bool(re.match(r"^\$\{?BASE_URL(?:_[A-Za-z0-9_]+)?\}?(?:[/?#:].*)?$", val))


def is_allowed_preview_var(val: str) -> bool:
    return bool(re.match(r"^\$\{?BASE_URL(?:_PREVIEW)?\}?(?:[/?#:].*)?$", val))


def is_bare_service_addr(val: str) -> bool:
    if re.match(r"^https?://", val):
        return True
    # 无协议的 host:port（如 preview.example.invalid:8080、localhost:4173、127.0.0.1:8080）
    if re.match(r"^[A-Za-z0-9.-]+:[0-9]{2,5}(?:[/?#].*)?$", val):
        return True
    return False


CURL_DATA_FLAGS = {
    "-d", "--data", "--data-raw", "--data-binary", "--data-urlencode", "--data-ascii",
    "-H", "--header", "-X", "--request", "-b", "--cookie", "-c", "--cookie-jar",
    "-o", "--output", "-u", "--user", "-A", "--user-agent", "-e", "--referer",
    "-F", "--form", "-T", "--upload-file", "--connect-timeout", "-m", "--max-time",
    "--retry", "--resolve", "-w", "--write-out", "-K", "--config",
}
CURL_URL_FLAGS = {"--url", "--proxy", "-x"}


def resolve_owner_task_num(file_path: str, check_id: str):
    if cli_task_num:
        return cli_task_num
    for s in (check_id, file_path):
        m = re.search(r"(?:^|[^A-Za-z0-9])T-?([0-9]+)(?:[^A-Za-z0-9]|$)", s, re.IGNORECASE)
        if m:
            return m.group(1)
    return None


def validate_command(file_path: str, line: int, check_id: str, raw_cmd: str, owner_task_num=None):
    errors = []
    cmd = strip_shell_comments_and_join(raw_cmd)
    segments = split_pipeline_segments(cmd)

    cwd_prefix = ""
    for op, seg in segments:
        tokens = tokenize_with_quotes(seg)
        if not tokens:
            continue

        # 跳过环境变量赋值前缀，找到真实可执行命令
        idx = 0
        while idx < len(tokens) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", tokens[idx]):
            idx += 1
        if idx >= len(tokens):
            continue
        exe = tokens[idx]
        # 剥离循环控制头（for x in ...; do cmd）中的 do
        if exe == "do" and idx + 1 < len(tokens):
            idx += 1
            exe = tokens[idx]

        if exe == "cd" and idx + 1 < len(tokens):
            d = tokens[idx + 1].rstrip("/")
            cwd_prefix = d if d != "." else ""
            continue

        # C3a. 实际执行的 exit $?（字面量打印如 printf 'exit $?' 的 exe 是 printf，不会命中）
        if exe == "exit":
            arg = tokens[idx + 1] if idx + 1 < len(tokens) else ""
            if re.match(r"^\$\{?\?\}?$", arg):
                errors.append('使用了 "exit $?" 传播失败，会导致后续脚本不执行，应改用 "|| exit 1"')

        # C3b. 使用 || true / || printf / || echo / || exit 0 掩盖失败
        if op == "||":
            # 若是 { ...; exit 1; } 这种显式以 exit 1 结尾的告警块则放行
            has_nonzero_exit = bool(re.search(r"\bexit\s+[1-9][0-9]*\b", seg))
            if not has_nonzero_exit:
                inner_exe = exe.lstrip("{(")
                if inner_exe in ("true", ":", "printf", "echo"):
                    errors.append(f'使用了 "|| {inner_exe}" 掩盖检查失败，应改用 "|| exit 1"')
                elif inner_exe == "exit":
                    arg = tokens[idx + 1] if idx + 1 < len(tokens) else "0"
                    if arg == "0":
                        errors.append('使用了 "|| exit 0" 掩盖检查失败，应改用 "|| exit 1"')

        # C2. 按参数用途判断服务地址与 git 基线
        if exe == "curl":
            i = idx + 1
            while i < len(tokens):
                t = tokens[i]
                if t in CURL_DATA_FLAGS:
                    i += 2
                    continue
                if any(t.startswith(f + "=") for f in CURL_DATA_FLAGS):
                    i += 1
                    continue
                if t in CURL_URL_FLAGS:
                    if i + 1 < len(tokens):
                        val = tokens[i + 1]
                        if not is_allowed_base_url_var(val):
                            errors.append(f"curl {t} 服务地址（{val}）未使用 $BASE_URL / $BASE_URL_* 变量")
                    i += 2
                    continue
                if t.startswith("--url=") or t.startswith("--proxy="):
                    val = t.split("=", 1)[1]
                    if not is_allowed_base_url_var(val):
                        errors.append(f"curl 服务地址（{val}）未使用 $BASE_URL / $BASE_URL_* 变量")
                    i += 1
                    continue
                if t.startswith("-"):
                    i += 1
                    continue
                # curl 位置参数视为服务地址
                if not is_allowed_base_url_var(t):
                    errors.append(f"curl 服务地址参数（{t}）未使用 $BASE_URL / $BASE_URL_* 变量")
                i += 1
        elif exe == "git" or (exe in ("sh", "bash") and idx + 1 < len(tokens) and tokens[idx + 1].startswith("scripts/")) or (
            exe.startswith("scripts/") and exe.endswith(".sh")
        ):
            pass
        else:
            is_web_check = any("web/scripts/check-" in t or "e2e/regression" in t or "web/e2e/" in t for t in tokens[idx:])
            is_text_cmd = exe in ("echo", "printf", "grep", "rg", "sed", "awk", "cat")
            prev_is_base_flag = False
            skip_next = False
            pos_args = []
            for t in tokens[idx + 1:]:
                if skip_next:
                    skip_next = False
                    continue
                if prev_is_base_flag:
                    prev_is_base_flag = False
                    continue
                if t in ("--base", "-b"):
                    prev_is_base_flag = True
                    continue
                if t.startswith("--base="):
                    continue
                if t in ("-d", "--data", "--data-raw", "-H", "--header"):
                    skip_next = True
                    continue
                if t.startswith("-"):
                    continue
                if re.match(r"^(origin|upstream)/[A-Za-z0-9._/-]+$", t) or re.match(r"^refs/(heads|remotes|tags)/", t):
                    errors.append(f"git 基线（{t}）出现在位置参数位置，应通过 --base {t} 传入")
                elif not is_text_cmd and is_bare_service_addr(t):
                    errors.append(f"预览地址参数使用了裸 URL 或无协议地址（{t}），应使用 $BASE_URL / $BASE_URL_PREVIEW 变量")
                pos_args.append(t)

            if is_web_check:
                for arg in pos_args:
                    if arg in ("dev", "main", "master", "HEAD") or arg.startswith("HEAD~"):
                        errors.append(f"git 基线（{arg}）出现在位置参数位置，应通过 --base {arg} 传入")

    # C4. 专属回归脚本路径与归属检查（兼容 cd web 后的 e2e/regression/...）
    if "e2e/regression" in cmd:
        if not re.search(r"(?:\$\{BASE_URL(?:_PREVIEW)?\}|\$BASE_URL(?:_PREVIEW)?(?![A-Za-z0-9_]))", cmd):
            errors.append("引用了 e2e/regression 脚本但未使用 $BASE_URL 或 $BASE_URL_PREVIEW 变量")

        if re.search(r"\b(for|while)\b", cmd) and "|| exit 1" not in cmd and "set -e" not in cmd:
            errors.append('循环执行 e2e/regression 脚本缺少 "|| exit 1" 失败传播')

        reg_refs = re.findall(r"(?:web/)?e2e/regression[^\s'\"`;|&)]*", cmd)
        for ref in reg_refs:
            m = re.match(r"^(?:web/)?e2e/regression/t([0-9]+)-[A-Za-z0-9._*-]+\.mjs$", ref)
            if not m:
                errors.append(
                    f"回归脚本路径（{ref}）不符合 web/e2e/regression/t<任务号>-*.mjs 规范（禁止目录整体循环或关键词匹配）"
                )
            elif owner_task_num and m.group(1) != owner_task_num:
                errors.append(
                    f"回归脚本路径（{ref}）属于任务 T-{m.group(1)}，与传入/所属任务 T-{owner_task_num} 不一致"
                )

    # C1 / Rule 4. 引用文件存在性检查（以目标分支为准）
    for tok in re.findall(r"(?:scripts|web|internal|cmd|\.cadora)/[A-Za-z0-9._/@-]+", cmd):
        if any(ch in tok for ch in ("*", "?", "$", "{", "}")):
            continue
        if "." not in Path(tok).name:
            continue
        exists = (tok in target_files) if target_files is not None else os.path.exists(tok)
        if not exists:
            errors.append(f"检查命令引用的文件在目标分支 {target} 上不存在：{tok}（机器检查必须在目标分支上实跑过）")

    return errors


source_files = collect_source_files()
all_entries = []
for sf in source_files:
    if sf.suffix == ".json":
        all_entries.extend(extract_from_json(sf))
    else:
        all_entries.extend(extract_from_yaml(sf))

if not all_entries:
    print("未找到可解析的任务检查命令来源（.cadora/ 下无任务元数据或配方检查），本次未能校验到任何检查命令，以退出码 0 结束。")
    sys.exit(0)

failures = []
for file_path, line, check_id, cmd in all_entries:
    owner_task_num = resolve_owner_task_num(file_path, check_id)
    errs = validate_command(file_path, line, check_id, cmd, owner_task_num=owner_task_num)
    for err in errs:
        failures.append(f"{file_path}:{line}: [{check_id}] {err}")

if failures:
    print(f"任务检查校验失败（对比目标分支 {target}，共发现 {len(failures)} 个问题）：")
    for f in failures:
        print(f"  {f}")
    sys.exit(1)

print(f"任务检查校验通过（目标分支 {target}）：共校验 {len(all_entries)} 条检查命令，未发现不合规项。")
sys.exit(0)
PY
