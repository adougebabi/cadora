package api

import (
	"archive/tar"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"

	"cadora/internal/store"
)

// Clickable code-mode designs: the space uploads the preview service's static build (site.tar.gz); it is
// unpacked once under <data>/prototype-sites/<prototype> and served under an unguessable token, in a
// sandbox without same-origin (it cannot reach the app's cookies or storage). The token is the access
// control: a sandboxed page sends no login cookie, so these files are served without a session.

const (
	maxSiteBytes = 100 << 20 // unpacked
	maxSiteFiles = 5000
)

var siteMu sync.Mutex // one unpacking at a time

func (s *Server) siteRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET "+store.SitePath+"{token}/{file...}", func(w http.ResponseWriter, r *http.Request) {
		token := r.PathValue("token")
		pid, archive, err := s.Store.PrototypeSite(token)
		if err != nil || !protoID.MatchString(pid) {
			http.NotFound(w, r)
			return
		}
		dir := filepath.Join(s.DataDir, "prototype-sites", pid)
		if err := unpackSiteOnce(archive, dir); err != nil {
			http.Error(w, "preview unavailable: "+err.Error(), http.StatusInternalServerError)
			return
		}
		name := path.Clean("/" + r.PathValue("file"))
		if name == "/" {
			name = "/index.html"
		}
		f, err := os.Open(filepath.Join(dir, filepath.FromSlash(name)))
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		fi, err := f.Stat()
		if err != nil || fi.IsDir() {
			http.NotFound(w, r)
			return
		}
		h := w.Header()
		ctype := mime.TypeByExtension(path.Ext(name))
		if ctype == "" {
			ctype = "application/octet-stream"
		}
		h.Set("Content-Type", ctype)
		h.Set("Cache-Control", "private, max-age=3600")
		// Module scripts load in CORS mode, and a sandboxed page's origin is opaque ("null").
		h.Set("Access-Control-Allow-Origin", "*")
		h.Set("X-Frame-Options", "SAMEORIGIN")
		self := s.origin(r) + store.SitePath + token + "/"
		h.Set("Content-Security-Policy", fmt.Sprintf("sandbox allow-scripts; default-src 'none'; script-src 'self' %[1]s 'unsafe-inline'; style-src 'self' %[1]s 'unsafe-inline'; img-src 'self' %[1]s data: blob:; font-src 'self' %[1]s data:; connect-src 'self' %[1]s; manifest-src 'self' %[1]s; frame-ancestors 'self'", self))
		http.ServeContent(w, r, name, fi.ModTime(), f)
	})
}

// unpackSiteOnce unpacks archive into dir unless that was done already.
func unpackSiteOnce(archive, dir string) error {
	siteMu.Lock()
	defer siteMu.Unlock()
	done := dir + ".unpacked" // next to the directory, so it is never served
	if _, err := os.Stat(done); err == nil {
		return nil
	}
	os.RemoveAll(dir)
	if err := unpackSite(archive, dir); err != nil {
		os.RemoveAll(dir)
		return err
	}
	return os.WriteFile(done, nil, 0o600)
}

// unpackSite extracts the regular files of a .tar.gz into dir, refusing paths that leave it and archives
// that unpack too large.
func unpackSite(archive, dir string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer f.Close()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	var total int64
	files := 0
	for {
		hd, err := tr.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		if hd.Typeflag != tar.TypeReg {
			continue
		}
		name := path.Clean("/" + hd.Name)
		if name == "/" || strings.Contains(hd.Name, "..") {
			return fmt.Errorf("bad path %q", hd.Name)
		}
		if files++; files > maxSiteFiles {
			return errors.New("too many files")
		}
		if total += hd.Size; total > maxSiteBytes {
			return errors.New("too large")
		}
		dst := filepath.Join(dir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(dst), 0o700); err != nil {
			return err
		}
		out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, io.LimitReader(tr, hd.Size))
		if cerr := out.Close(); err == nil {
			err = cerr
		}
		if err != nil {
			return err
		}
	}
}
