// Package spacebuild identifies the space side of the program by its source. A space whose build differs
// from the server's is offered the server's binary; a server-only change leaves the id alone, so deploying
// the server does not restart every space.
//
// It replaces a revision number people had to bump by hand: it was forgotten again and again, and a guard
// test could only notice a changed feature list, not changed behaviour (2026-12-31).
package spacebuild

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io/fs"
	"strings"
	"sync"

	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/knowledge"
	"cadora/internal/onboard"
	"cadora/internal/processes"
	"cadora/internal/space"
)

// sources are the packages that decide what a space does. The other packages it links (store, model, …)
// hold shared types and the control plane's own logic: a new field there does nothing on a space until one
// of these packages reads it. spacebuild_test.go fails when the space links a package listed in neither.
var sources = []struct {
	name string
	fs   embed.FS
}{
	{"engine", engine.Source}, {"flow", flow.Source}, {"knowledge", knowledge.Source},
	{"onboard", onboard.Source}, {"processes", processes.Source}, {"space", space.Source},
}

// ID is the build id of the space side of this program.
var ID = sync.OnceValue(func() string {
	h := sha256.New()
	for _, s := range sources {
		// WalkDir goes in name order, so the id depends on nothing but the files.
		err := fs.WalkDir(s.fs, ".", func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() || strings.HasSuffix(p, "_test.go") {
				return err
			}
			raw, err := fs.ReadFile(s.fs, p)
			if err != nil {
				return err
			}
			sum := sha256.Sum256(raw)
			h.Write([]byte(s.name + "/" + p + "\x00"))
			h.Write(sum[:])
			return nil
		})
		if err != nil {
			panic("spacebuild: " + err.Error()) // embedded files: cannot fail
		}
	}
	return hex.EncodeToString(h.Sum(nil))[:16]
})
