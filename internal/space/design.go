package space

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

// runDir is where a run keeps files outside the repository (prototypes, downloaded attachments).
func (n *Node) runDir(runID string) string { return filepath.Join(n.Dir, "space", "runs", runID) }

// fetchFiles downloads the run's attachments and puts their local paths into the brief ({{file:<path>}}).
func (n *Node) fetchFiles(ctx context.Context, spec *store.RunSpec, rep *reporter) error {
	dir := n.runDir(spec.RunID)
	for _, f := range spec.Files {
		clean := filepath.Clean(f.Path)
		if strings.HasPrefix(clean, "..") || filepath.IsAbs(clean) {
			return fmt.Errorf("附件路径不合法：%s", f.Path)
		}
		dst := filepath.Join(dir, clean)
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return err
		}
		req, _ := http.NewRequestWithContext(ctx, "GET", n.Cfg.Server+"/space/v1/artifacts/"+f.ArtifactID, nil)
		req.Header.Set("Authorization", "Bearer "+n.Cfg.Token)
		res, err := n.HTTP.Do(req)
		if err != nil {
			return err
		}
		data, _ := io.ReadAll(io.LimitReader(res.Body, store.MaxArtifactBytes+1))
		res.Body.Close()
		if res.StatusCode != 200 {
			return fmt.Errorf("下载附件 %s 失败：%d", f.Path, res.StatusCode)
		}
		if err := os.WriteFile(dst, data, 0o600); err != nil {
			return err
		}
		spec.Brief = strings.ReplaceAll(spec.Brief, "{{file:"+f.Path+"}}", dst)
		rep.log("附件就绪：" + f.Path)
	}
	return nil
}

// design runs the design bot against a read-only view of the target branch and collects its prototype:
// a self-contained HTML file plus notes, served locally for screenshots, then uploaded.
func (n *Node) design(ctx context.Context, spec store.RunSpec, rep *reporter, run func(work, brief string, env map[string]string) (summary string, ok bool, quota *store.RunResult)) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	rep.activity("看现有界面")
	work, _, err := n.prepare(ctx, spec, rep, false)
	if err != nil {
		return failed("准备工作区失败：%v", err)
	}
	protoDir := filepath.Join(n.runDir(spec.RunID), "prototype")
	os.RemoveAll(protoDir)
	if err := os.MkdirAll(protoDir, 0o700); err != nil {
		return failed("%v", err)
	}
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		return failed("%v", err)
	}
	brief := strings.ReplaceAll(spec.Brief, "{{prototype_dir}}", protoDir)
	summary, ok, quota := run(work, brief, map[string]string{"PROTOTYPE_DIR": protoDir})
	if quota != nil {
		return *quota
	}
	// A design run never changes the repository.
	git(context.WithoutCancel(ctx), work, "checkout", "-q", "--", ".")
	git(context.WithoutCancel(ctx), work, "clean", "-qfd")
	if ctx.Err() != nil {
		return store.RunResult{}
	}
	html, err := os.ReadFile(filepath.Join(protoDir, "index.html"))
	if err != nil {
		return failed("原型文件没有写出来（%s）：%s", "index.html", firstNonEmptyStr(summary, "设计 bot 没有交付"))
	}
	if len(html) > store.MaxArtifactBytes {
		return failed("原型文件太大（超过 %d MB）", store.MaxArtifactBytes>>20)
	}
	if !ok {
		rep.log("设计 bot 报告没有完全完成，但原型文件已经写出，先交给你看")
	}

	// Screenshots: serve the prototype directory on a local port.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	var shots []model.Screenshot
	if err == nil {
		srv := &http.Server{Handler: http.FileServer(http.Dir(protoDir))}
		go srv.Serve(l)
		port := l.Addr().(*net.TCPAddr).Port
		env := &verifyEnv{work: protoDir, port: port, baseURL: "http://127.0.0.1:" + strconv.Itoa(port)}
		shots = n.screenshots(ctx, env, spec.RunID, []ScreenshotSpec{{Name: "prototype", Path: "/index.html", Viewports: []int{375, 1280}}}, rep)
		srv.Close()
	}
	rep.activity("上传原型")
	var up struct {
		ID string `json:"id"`
	}
	if _, err := n.upload(ctx, spec.RunID, "prototype.html", html, &up); err != nil {
		return failed("上传原型失败：%v", err)
	}
	res := store.RunResult{Outcome: "succeeded", Summary: summary, PrototypeArtifact: up.ID, Screenshots: shots}
	if notes, err := os.ReadFile(filepath.Join(protoDir, "notes.md")); err == nil && len(notes) > 0 {
		var nu struct {
			ID string `json:"id"`
		}
		if _, err := n.upload(ctx, spec.RunID, "notes.md", notes, &nu); err == nil {
			res.NotesArtifact = nu.ID
		}
	}
	return res
}
