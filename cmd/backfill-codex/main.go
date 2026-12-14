// Command backfill-codex repairs existing ledgers without starting the server or migrating.
package main

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"cadora/internal/pricing"
	_ "modernc.org/sqlite"
)

func main() {
	path := flag.String("db", "", "SQLite database")
	apply := flag.Bool("apply", false, "write changes (default is read-only preview)")
	dir := flag.String("backup-dir", "", "existing backup directory, required with -apply")
	history := flag.String("history", "", "JSON array of verified historical bot, batch or CLI settings")
	flag.Parse()
	if *path == "" || *apply != (*dir != "") || flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	var facts []fact
	if *history != "" {
		b, err := os.ReadFile(*history)
		if err != nil {
			log.Fatal(err)
		}
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		if !json.Valid(b) {
			log.Fatal("历史证据 JSON 无效")
		}
		if err = dec.Decode(&facts); err != nil {
			log.Fatal(err)
		}
		for _, f := range facts {
			if f.Project == "" || f.Bot == "" || f.Space == "" || f.FromMS <= 0 || f.UntilMS <= f.FromMS || strings.TrimSpace(f.Model) == "" || strings.TrimSpace(f.Source) == "" {
				log.Fatal("历史证据缺少项目、bot、空间、有效时间、模型或来源")
			}
		}
	}
	r, err := run(*path, *dir, facts)
	if err != nil {
		log.Fatal(err)
	}
	if err = json.NewEncoder(os.Stdout).Encode(r); err != nil {
		log.Fatal(err)
	}
}

// A verified historical setting applies to starts in [FromMS, UntilMS).
// Supply RunIDs to restrict evidence to a confirmed batch within that window.
type fact struct {
	Project, Bot, Space, Model, Source string
	FromMS, UntilMS                    int64
	RunIDs                             []string
}
type item struct {
	LedgerID            int64
	RunID, Time, Reason string
	Model               string  `json:",omitempty"`
	USD                 float64 `json:",omitempty"`
}
type report struct {
	Preview                   bool
	Backup                    string
	Planned, Updated, Skipped int
	Items                     []item
}

func open(path, mode string) (*sql.DB, error) {
	abs, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	u := url.URL{Scheme: "file", Path: abs, RawQuery: "mode=" + mode + "&_pragma=busy_timeout(5000)"}
	if mode == "rw" {
		u.RawQuery += "&_txlock=immediate"
	}
	db, err := sql.Open("sqlite", u.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func backup(db *sql.DB, dir string) (string, error) {
	f, err := os.CreateTemp(dir, "codex-*.sqlite")
	if err != nil {
		return "", err
	}
	path := f.Name()
	if err = f.Close(); err != nil {
		return "", err
	}
	if _, err = db.Exec("VACUUM INTO ?", path); err != nil {
		return "", err
	}
	// VACUUM INTO does not guarantee the output has reached disk.
	saved, err := os.OpenFile(path, os.O_RDWR, 0)
	if err != nil {
		return "", err
	}
	err = saved.Sync()
	closeErr := saved.Close()
	if err != nil {
		return "", err
	}
	if closeErr != nil {
		return "", closeErr
	}
	copyDB, err := open(path, "ro")
	if err != nil {
		return "", err
	}
	defer copyDB.Close()
	var status string
	if err = copyDB.QueryRow("PRAGMA integrity_check").Scan(&status); err != nil {
		return "", err
	}
	if status != "ok" {
		return "", fmt.Errorf("备份完整性校验失败 %s", status)
	}
	var count int
	if err = copyDB.QueryRow("SELECT COUNT(*) FROM usage_ledger").Scan(&count); err != nil {
		return "", err
	}
	log.Printf("已校验备份 %s，账本 %d 条", path, count)
	return path, nil
}

func run(path, dir string, facts []fact) (report, error) {
	r := report{Preview: dir == "", Items: []item{}}
	mode := "ro"
	if !r.Preview {
		mode = "rw"
	}
	db, err := open(path, mode)
	if err != nil {
		return r, err
	}
	defer db.Close()
	var version int
	if !r.Preview {
		if err = db.QueryRow("PRAGMA data_version").Scan(&version); err != nil {
			return r, err
		}
		r.Backup, err = backup(db, dir)
		if err != nil {
			return r, err
		}
	}
	tx, err := db.Begin()
	if err != nil {
		return r, err
	}
	defer tx.Rollback()
	if !r.Preview {
		var current int
		if err = tx.QueryRow("PRAGMA data_version").Scan(&current); err != nil {
			return r, err
		}
		if current != version {
			return r, fmt.Errorf("备份期间数据库有其他提交，请重新执行")
		}
	}
	rows, err := tx.Query(`SELECT u.id,u.run_id,u.at,u.project_id,u.bot_id,u.tokens_in,u.tokens_out,u.tokens_cached,u.tokens_cache_write,u.cost,
 coalesce(r.space_id,''),coalesce(r.started,0),coalesce(r.spec,'{}'),coalesce(r.result,'{}')
 FROM usage_ledger u LEFT JOIN runs r ON r.id=u.run_id AND r.bot_id=u.bot_id AND lower(r.engine)='codex' AND u.kind='run'
 WHERE lower(u.engine)='codex' AND trim(coalesce(u.model,''))='' ORDER BY u.id`)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	for rows.Next() {
		var x record
		if err = rows.Scan(&x.LedgerID, &x.RunID, &x.at, &x.project, &x.bot, &x.in, &x.out, &x.cached, &x.write, &x.cost, &x.space, &x.started, &x.spec, &x.result); err != nil {
			return r, err
		}
		x.Time = time.UnixMilli(x.at).UTC().Format(time.RFC3339Nano)
		x.Reason = x.resolve(facts)
		if x.Model == "" {
			r.Skipped++
		} else {
			r.Planned++
		}
		r.Items = append(r.Items, x.item)
	}
	if err = rows.Err(); err != nil {
		return r, err
	}
	if r.Preview {
		return r, nil
	}
	for _, x := range r.Items {
		if x.Model == "" {
			continue
		}
		res, err := tx.Exec(`UPDATE usage_ledger SET model=?,cost=? WHERE id=? AND lower(engine)='codex' AND trim(coalesce(model,''))=''`, x.Model, x.USD, x.LedgerID)
		if err != nil {
			return r, err
		}
		n, err := res.RowsAffected()
		if err != nil || n != 1 {
			return r, fmt.Errorf("账本 %d 更新失败", x.LedgerID)
		}
	}
	if err = tx.Commit(); err == nil {
		r.Updated = r.Planned
	}
	return r, err
}

type record struct {
	item
	project, bot, space, spec, result   string
	at, started, in, out, cached, write int64
	cost                                float64
}

func (x *record) resolve(facts []fact) string {
	if x.RunID == "" || x.spec == "{}" && x.result == "{}" && x.started == 0 {
		return "缺少匹配的 Codex 运行"
	}
	var spec struct {
		RunID, ProjectID string
		Engine           struct{ Key, Model, SessionID string }
	}
	var result struct{ Model string }
	if json.Unmarshal([]byte(x.spec), &spec) != nil || json.Unmarshal([]byte(x.result), &result) != nil {
		return "运行快照损坏"
	}
	if spec.RunID != "" && spec.RunID != x.RunID || spec.ProjectID != "" && spec.ProjectID != x.project || spec.Engine.Key != "" && !strings.EqualFold(spec.Engine.Key, "codex") {
		return "运行快照与账本不匹配"
	}
	m, source := strings.TrimSpace(result.Model), "运行结果"
	if m == "" || m == "codex-unknown" {
		m, source = strings.TrimSpace(spec.Engine.Model), "派工时的 bot 配置"
		if m == "" {
			if spec.Engine.SessionID != "" {
				return "恢复会话，无法确认沿用的模型"
			}
			for _, f := range facts {
				if f.Project != x.project || f.Bot != x.bot || f.Space != x.space || x.started < f.FromMS || x.started >= f.UntilMS || f.RunIDs != nil && !slices.Contains(f.RunIDs, x.RunID) {
					continue
				}
				candidate := strings.TrimSpace(f.Model)
				if m != "" && m != candidate {
					return "历史模型证据冲突"
				}
				m, source = candidate, f.Source
			}
		}
	}
	if m == "" {
		return "运行未记录模型，缺少同批次、bot 或 CLI 默认模型的历史证据"
	}
	if x.in < 0 || x.out < 0 || x.cached < 0 || x.write < 0 || x.cost < 0 || x.in+x.out <= 0 {
		return "缺少有效 token 用量"
	}
	cost, ok := pricing.Calculate(m, x.in, x.out, x.cached, x.write)
	if !ok {
		return "价格表未收录 " + m
	}
	if x.cost > 0 {
		cost = x.cost
		source += "，保留已有费用"
	}
	x.Model, x.USD = m, cost
	return source
}
