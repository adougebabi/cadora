package main

import (
	"flag"
	"fmt"
	"io"
	"text/tabwriter"

	"cadora/internal/brand"
	"cadora/internal/store"
)

func usageCmd(args []string, out io.Writer) error {
	fs := flag.NewFlagSet("usage", flag.ExitOnError)
	dir := dataDir(fs)
	project := fs.String("project", "", "project ID")
	days := fs.Int("days", 0, "tasks completed in the last N days (default all history)")
	fs.Parse(args)
	if *project == "" || fs.NArg() != 0 || *days < 0 {
		return fmt.Errorf("usage: %s usage --project <id> [--days N] [--data DIR]", brand.Binary)
	}
	s, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer s.Close()
	var since int64
	if *days > 0 {
		since = s.Now().AddDate(0, 0, -*days).UnixMilli()
	}
	report, err := s.CompletedUsage(*project, since)
	if err != nil {
		return err
	}
	return printUsage(out, report)
}

func printUsage(out io.Writer, report store.UsageReport) error {
	table := tabwriter.NewWriter(out, 0, 0, 2, ' ', 0)
	fmt.Fprintln(table, "Task\tRuns\tSent back\tInput\tOutput\tCached\tUSD\tTime")
	var input, output, cached, rework int64
	var cost float64
	var priced int
	for _, t := range report.Tasks {
		price := "—"
		if t.CostKnown {
			price = fmt.Sprintf("%.4f", t.Cost)
			cost += t.Cost
			priced++
		}
		fmt.Fprintf(table, "%s\t%d\t%d\t%d\t%d\t%d\t%s\t%ds\n", t.ID, t.Runs, t.Reworks, t.Input, t.Output, t.Cached, price, t.Seconds)
		input += t.Input
		output += t.Output
		cached += t.Cached
		rework += t.ReworkTokens
	}
	if err := table.Flush(); err != nil {
		return err
	}
	n := len(report.Tasks)
	avgTokens, avgPrice := "—", "—"
	if n > 0 {
		avgTokens = fmt.Sprintf("%.1f", float64(input+output)/float64(n))
	}
	if priced > 0 {
		avgPrice = fmt.Sprintf("$%.4f", cost/float64(priced))
	}
	percent := func(part, total int64) string {
		if total == 0 {
			return "—"
		}
		return fmt.Sprintf("%.1f%%", 100*float64(part)/float64(total))
	}
	_, err := fmt.Fprintf(out, "\n完成任务 %d  平均每任务 token %s  平均费用 %s（可计费 %d 项）\n缓存命中率 %s  PM 用量占比（期间全项目）%s  打回重做用量占比 %s\n",
		n, avgTokens, avgPrice, priced, percent(cached, input), percent(report.PMTokens, report.ProjectTokens), percent(rework, input+output))
	return err
}
