package space

import (
	"context"
	"fmt"
	"image"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestVisualEvidence(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "evidence"), 0700); err != nil {
		t.Fatal(err)
	}
	n := Node{Cfg: &Config{Server: "http://control"}, HTTP: &http.Client{Transport: patrolTransport{http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/space/v1/runs/R-402/artifacts/visual-") {
			t.Errorf("wrong run %s", r.URL.Path)
		}
		fmt.Fprintf(w, `{"id":%q}`, filepath.Base(r.URL.Path))
	})}}}
	vars := map[string]string{"BASE_URL": "http://localhost:4000"}
	targets := []visualTarget{{Page: "/#/inbox", Component: "待合并卡", State: "缺图", Fix: true}, {Page: "/#/task", Component: "任务详情", State: "展开", Fix: true}}
	for i, target := range targets {
		for _, width := range []int{390, 500, 768, 1024, 1280, 1440} {
			for _, before := range []bool{false, true} {
				im := visualImage{Width: width, Before: before, File: fmt.Sprintf("evidence/%d-%d-%t.png", i, width, before), Revision: "head", URL: vars["BASE_URL"] + target.Page}
				if before {
					im.Revision = "base"
					im.URL = "http://localhost:4001" + target.Page
				}
				f, err := os.Create(filepath.Join(dir, im.File))
				if err != nil {
					t.Fatal(err)
				}
				if err := png.Encode(f, image.NewRGBA(image.Rect(0, 0, width, 20))); err != nil {
					t.Fatal(err)
				}
				f.Close()
				targets[i].Images = append(targets[i].Images, im)
			}
		}
	}
	collect := func() (int, string) {
		shots, issue := n.visualEvidence(context.Background(), "R-402", dir, "head", "base", vars, targets)
		return len(shots), issue
	}
	if count, issue := collect(); count != 24 || issue != "" {
		t.Fatalf("%d %s", count, issue)
	}
	ims := targets[0].Images
	ims[0].URL = vars["BASE_URL"] + "/"
	ims[1].Revision = "other"
	ims[2].File = ims[0].File
	ims[3].File = "../old.png"
	ims[4].URL = "http://localhost:5000/#/inbox"
	ims[7].Revision = "other" // 1024px before
	if count, issue := collect(); count != 18 || !strings.Contains(issue, "待合并卡") || !strings.Contains(issue, "500px 改动前") || !strings.Contains(issue, "1024px 改动前") || strings.Contains(issue, "任务详情") {
		t.Fatalf("%d %s", count, issue)
	}
	vars[beforeUnavailableEnv] = "1"
	if count, issue := collect(); count != 9 || !strings.Contains(issue, "改动后") || strings.Contains(issue, "改动前") {
		t.Fatalf("before preview unavailable: %d %s", count, issue)
	}
}
