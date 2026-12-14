package store

import "testing"

func TestCleanupReportSpace(t *testing.T) {
	for _, tc := range []struct {
		bytes int64
		want  string
	}{
		{512, "不足 0.01 MB"},
		{72 << 20, " 72 MB"},
		{1 << 30, " 1.00 GB"},
		{1148680054, " 1.07 GB"},
	} {
		got := (CleanupTotals{Directories: 1, Bytes: tc.bytes}).text()
		if got != "我清理了 1 个工作目录，释放了"+tc.want+"空间。" {
			t.Errorf("%d bytes: %s", tc.bytes, got)
		}
	}
}
