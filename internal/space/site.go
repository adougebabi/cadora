package space

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"cadora/internal/store"
)

// uploadSite packs the static build a code-mode design's preview service left in dir (relative to the
// worktree) and uploads it as the run's site.tar.gz artifact.
func (n *Node) uploadSite(ctx context.Context, runID, work, dir string) (string, error) {
	clean := filepath.Clean(dir)
	if filepath.IsAbs(clean) || strings.HasPrefix(clean, "..") {
		return "", fmt.Errorf("site 目录不合法：%s", dir)
	}
	root := filepath.Join(work, clean)
	if _, err := os.Stat(filepath.Join(root, "index.html")); err != nil {
		return "", fmt.Errorf("%s 里没有 index.html", dir)
	}
	data, err := packSite(root, store.MaxArtifactBytes)
	if err != nil {
		return "", err
	}
	var up struct {
		ID string `json:"id"`
	}
	if _, err := n.upload(ctx, runID, "site.tar.gz", data, &up); err != nil {
		return "", err
	}
	return up.ID, nil
}

// packSite makes a .tar.gz of the regular files under root (symlinks and other special files are left
// out), refusing to grow past limit bytes.
func packSite(root string, limit int) ([]byte, error) {
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if err := tw.WriteHeader(&tar.Header{Name: filepath.ToSlash(rel), Mode: 0o644, Size: info.Size(), Typeflag: tar.TypeReg}); err != nil {
			return err
		}
		f, err := os.Open(path)
		if err != nil {
			return err
		}
		_, err = io.Copy(tw, f)
		f.Close()
		if err != nil {
			return err
		}
		if buf.Len() > limit {
			return errors.New("预览太大")
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	if err := tw.Close(); err != nil {
		return nil, err
	}
	if err := gz.Close(); err != nil {
		return nil, err
	}
	if buf.Len() > limit {
		return nil, fmt.Errorf("预览压缩后超过 %d MB", limit>>20)
	}
	return buf.Bytes(), nil
}
