#!/bin/sh
# 校验任务验收检查命令是否符合 rule/check-writing 与 rule/check-self-verify：
#   1) 预览地址参数：禁止 $BASE_URL / $BASE_URL_PREVIEW 之外的裸 URL，禁止位置参数形式的 git 基线（如 origin/dev）
#   2) 失败传播：禁止 exit $?，应使用 || exit 1
#   3) 专属脚本路径：web/e2e/regression 下的脚本必须匹配 web/e2e/regression/t<任务号>-*.mjs（禁止目录整体循环或关键词/通配符匹配）
#   4) 引用文件存在性：检查命令引用的仓库文件必须存在
#
# 用法：sh scripts/check-task-checks.sh [target-ref]
set -eu

if [ $# -gt 0 ]; then
  target=$1
elif [ -n "${GITHUB_BASE_REF:-}" ]; then
  target=origin/$GITHUB_BASE_REF
else
  target=origin/dev
fi

root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
cd "$root"

if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git rev-parse -q --verify HEAD >/dev/null 2>&1; then
  if [ $# -gt 0 ] && ! git rev-parse -q --verify "$target^{commit}" >/dev/null 2>&1; then
    echo "检查脚本校验没法运行：找不到目标分支 $target。" >&2
    exit 2
  fi
fi

exec python3 - "$target" <<'PY'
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

    # 1. 配方里注册的检查 (.cadora/recipes/*.{yaml,yml,json})
    recipes_dir = cadora / "recipes"
    if recipes_dir.is_dir():
        for ext in ("*.yaml", "*.yml", "*.json"):
            for p in sorted(recipes_dir.glob(ext)):
                add(p)

    # 2. .cadora/tasks/ 与 .cadora/checks/ 下的任务元数据
    for sub in ("tasks", "checks"):
        d = cadora / sub
        if d.is_dir():
            for ext in ("*.yaml", "*.yml", "*.json"):
                for p in sorted(d.rglob(ext)):
                    add(p)

    # 3. .cadora/ 根目录下的任务检查元数据文件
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


def find_json_line(raw_lines, needle, start_idx=0):
    if not needle:
        return start_idx + 1
    first_line = needle.splitlines()[0]
    escaped = json.dumps(first_line, ensure_ascii=False)[1:-1]
    for idx in range(start_idx, len(raw_lines)):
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

    def walk(node, hint_id="check"):
        if isinstance(node, dict):
            item_id = str(node.get("id") or node.get("name") or hint_id)
            for key in ("run", "command", "cmd", "check"):
                val = node.get(key)
                if isinstance(val, str) and val.strip():
                    ln = find_json_line(raw_lines, val)
                    entries.append((path.as_posix(), ln, item_id, val))
            for key in ("checks", "criteria", "tasks"):
                sub = node.get(key)
                if isinstance(sub, list):
                    for idx, elem in enumerate(sub):
                        if isinstance(elem, str) and elem.strip():
                            ln = find_json_line(raw_lines, elem)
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


def strip_shell_comments(cmd: str) -> str:
    lines = []
    for line in cmd.splitlines():
        stripped = line.lstrip()
        if stripped.startswith("#"):
            continue
        lines.append(line)
    return "\n".join(lines)


def split_segments(cmd: str):
    return [seg.strip() for seg in re.split(r"(?:&&|\|\||;|\||\n)", cmd) if seg.strip()]


def tokenize(seg: str):
    try:
        return shlex.split(seg, posix=True)
    except ValueError:
        return seg.split()


def current_branch_task_num():
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--abbrev-ref", "HEAD"],
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
    except Exception:
        return None
    m = re.search(r"\bT-([0-9]+)\b", out, re.IGNORECASE)
    return m.group(1) if m else None


def resolve_owner_task_num(file_path: str, check_id: str, branch_task_num):
    for s in (check_id, file_path):
        m = re.search(r"(?:^|[^A-Za-z0-9])T-?([0-9]+)(?:[^A-Za-z0-9]|$)", s, re.IGNORECASE)
        if m:
            return m.group(1)
    return branch_task_num


def validate_command(file_path: str, line: int, check_id: str, raw_cmd: str, owner_task_num=None):
    errors = []
    cmd = strip_shell_comments(raw_cmd)

    # 1a. 裸 URL 检查（$BASE_URL / $BASE_URL_PREVIEW 之外的 http:// 或 https://）与非允许的服务地址变量
    bare_urls = re.findall(r"https?://[^\s'\"`<>|;&)]+", cmd)
    for url in bare_urls:
        errors.append(f"预览地址使用了裸 URL（{url}），应使用 $BASE_URL 或 $BASE_URL_PREVIEW 变量")

    for var in re.findall(r"\$\{?(BASE_URL[A-Za-z0-9_]*)\}?", cmd):
        if var not in ("BASE_URL", "BASE_URL_PREVIEW"):
            errors.append(f"服务地址使用了非 $BASE_URL / $BASE_URL_PREVIEW 变量（${var}）")

    # 1b. 位置参数形式的 git 基线检查（如 origin/dev）
    segments = split_segments(cmd)
    for seg in segments:
        tokens = tokenize(seg)
        if not tokens:
            continue
        # 跳过环境变量赋值前缀，找到真实可执行命令
        idx = 0
        while idx < len(tokens) and re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", tokens[idx]):
            idx += 1
        if idx >= len(tokens):
            continue
        exe = tokens[idx]
        # git 子命令和 scripts/*.sh 本身以分支名作为位置参数，不在此限
        if exe == "git" or re.match(r"^(sh|bash)$", exe) and idx + 1 < len(tokens) and tokens[idx + 1].startswith("scripts/"):
            continue
        if exe.startswith("scripts/") and exe.endswith(".sh"):
            continue

        is_web_check = any("web/scripts/check-" in t or "web/e2e/" in t for t in tokens[idx:])
        prev_is_base_flag = False
        pos_args = []
        for t in tokens[idx + 1:]:
            if prev_is_base_flag:
                prev_is_base_flag = False
                continue
            if t in ("--base", "-b"):
                prev_is_base_flag = True
                continue
            if t.startswith("--base="):
                continue
            if t.startswith("-"):
                continue
            if re.match(r"^(origin|upstream)/[A-Za-z0-9._/-]+$", t) or re.match(r"^refs/(heads|remotes|tags)/", t):
                errors.append(f"git 基线（{t}）出现在位置参数位置，应通过 --base {t} 传入")
            pos_args.append(t)

        if is_web_check:
            for arg in pos_args:
                if arg in ("dev", "main", "master", "HEAD") or arg.startswith("HEAD~"):
                    errors.append(f"git 基线（{arg}）出现在位置参数位置，应通过 --base {arg} 传入")

    # 2. 失败传播检查：禁止 exit $?
    if re.search(r"\bexit\s+['\"]?\$\{\?\}?['\"]?|\bexit\s+['\"]?\$\?['\"]?", cmd):
        errors.append('使用了 "exit $?" 传播失败，会导致后续脚本不执行，应改用 "|| exit 1"')

    # 3. 专属脚本路径与预览地址变量检查（引用 web/e2e/regression 时）
    if "web/e2e/regression" in cmd:
        if not re.search(r"(?:\$\{BASE_URL(?:_PREVIEW)?\}|\$BASE_URL(?:_PREVIEW)?(?![A-Za-z0-9_]))", cmd):
            errors.append("引用了 web/e2e/regression 脚本但未使用 $BASE_URL 或 $BASE_URL_PREVIEW 变量")

        if re.search(r"\b(for|while)\b", cmd) and "|| exit 1" not in cmd and "set -e" not in cmd:
            errors.append('循环执行 web/e2e/regression 脚本缺少 "|| exit 1" 失败传播')

        reg_refs = re.findall(r"web/e2e/regression[^\s'\"`;|&)]*", cmd)
        for ref in reg_refs:
            m = re.match(r"^web/e2e/regression/t([0-9]+)-[A-Za-z0-9._*-]+\.mjs$", ref)
            if not m:
                errors.append(
                    f"回归脚本路径（{ref}）不符合 web/e2e/regression/t<任务号>-*.mjs 规范（禁止目录整体循环或关键词匹配）"
                )
            elif owner_task_num and m.group(1) != owner_task_num:
                errors.append(
                    f"回归脚本路径（{ref}）属于任务 T-{m.group(1)}，与所属任务 T-{owner_task_num} 不一致"
                )

    # 4. 引用文件存在性检查
    for tok in re.findall(r"(?:scripts|web|internal|cmd|\.cadora)/[A-Za-z0-9._/@-]+", cmd):
        if any(ch in tok for ch in ("*", "?", "$", "{", "}")):
            continue
        if "." not in Path(tok).name:
            continue
        if not os.path.exists(tok):
            errors.append(f"检查命令引用的文件不存在：{tok}（机器检查必须在目标分支上实跑过，新增文件须已存在）")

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

branch_task_num = current_branch_task_num()
failures = []
for file_path, line, check_id, cmd in all_entries:
    owner_task_num = resolve_owner_task_num(file_path, check_id, branch_task_num)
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
