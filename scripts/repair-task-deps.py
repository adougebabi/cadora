"""T-352. Preview with python3 scripts/repair-task-deps.py DB.
Only after all writers enforce T-351, add --apply-after-t351 BACKUP.
Use a new backup path on the database host.
"""

import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import time


def changes(db):
    tasks = {key: (project, parent) for key, project, parent in
             db.execute("SELECT id, project_id, parent_id FROM tasks")}
    rows = db.execute("""
        SELECT id, deps FROM tasks
        WHERE state NOT IN ('done','canceled') AND deps NOT IN ('','[]','null')
        ORDER BY id
    """)
    for key, raw in rows:
        deps = json.loads(raw)
        if not isinstance(deps, list):
            raise ValueError(f"{key}: deps must be an array")
        project, parent = tasks[key]
        forbidden = {key}
        while parent and parent not in forbidden:
            forbidden.add(parent)
            if parent not in tasks:
                break
            parent = tasks[parent][1]
        kept = [d for d in deps if isinstance(d, str) and d in tasks
                and tasks[d][0] == project and d not in forbidden]
        if kept != deps:
            yield key, raw, json.dumps(kept, separators=(",", ":"))


def backup(uri, path):
    # A separate reader can snapshot while BEGIN IMMEDIATE excludes other writers.
    with path.open("xb"):
        path.chmod(0o600)
    with closing(sqlite3.connect(uri + "?mode=ro", uri=True)) as src, \
            closing(sqlite3.connect(path)) as dst:
        src.backup(dst)
        count = src.execute("SELECT count(*) FROM tasks").fetchone()
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as check:
        if check.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or \
                check.execute("SELECT count(*) FROM tasks").fetchone() != count:
            raise RuntimeError(f"backup verification failed: {path}")
    print(f"已校验备份 {path}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("--apply-after-t351", type=Path, metavar="BACKUP")
    args = parser.parse_args()
    target = args.apply_after_t351
    uri = args.database.resolve(strict=True).as_uri()
    mode = "rw" if target else "ro"
    with closing(sqlite3.connect(uri + "?mode=" + mode, uri=True)) as db, db:
        db.execute("BEGIN IMMEDIATE" if target else "BEGIN")
        plan = list(changes(db))
        if target and plan:
            backup(uri, target.absolute())
            now = time.time_ns() // 1_000_000
            for key, _, new in plan:
                db.execute("UPDATE tasks SET deps=?, updated=? WHERE id=?", (new, now, key))
            if next(changes(db), None):
                raise RuntimeError("仍有非法依赖，回滚修复")
    print(f"{'已修改' if target else '预计修改'} {len(plan)} 个任务")
    for key, old, new in plan:
        print(f"{key}  {old} -> {new}")


if __name__ == "__main__":
    main()
