package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"time"

	"cadora/internal/brand"
)

// retroCmd prints the retrospective digest (the issue list PM writes its retrospective from) as JSON.
// It only reads the database and calls no model, so it can be run on the server to check the findings.
func retroCmd(args []string, out io.Writer) error {
	fs := flag.NewFlagSet("retro", flag.ExitOnError)
	dir := dataDir(fs)
	project := fs.String("project", "", "project ID")
	days := fs.Int("days", 7, "look at the last N days")
	fs.Parse(args)
	if *project == "" || fs.NArg() != 0 || *days <= 0 {
		return fmt.Errorf("usage: %s retro --project <id> [--days N] [--data DIR]", brand.Binary)
	}
	s, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer s.Close()
	until := s.Now()
	d, err := s.Retro(*project, until.Add(-time.Duration(*days)*24*time.Hour).UnixMilli(), until.UnixMilli()+1)
	if err != nil {
		return err
	}
	enc := json.NewEncoder(out)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	return enc.Encode(d)
}
