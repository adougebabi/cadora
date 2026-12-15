package model

import (
	"testing"
	"time"
)

func TestRetroAllowed(t *testing.T) {
	bj := func(day, h, m int) time.Time { return time.Date(2026, 12, day, h, m, 0, 0, Beijing) } // 12-14 is a Monday
	offPeak := ProjectSettings{RetroWindows: []TimeRange{{"18:00", "09:00"}, {"12:00", "14:00"}}, RetroWeekends: true}
	for _, c := range []struct {
		name string
		s    ProjectSettings
		at   time.Time
		want bool
	}{
		{"no window: any time", ProjectSettings{}, bj(14, 10, 0), true},
		{"peak morning", offPeak, bj(14, 10, 0), false},
		{"lunch", offPeak, bj(14, 12, 30), true},
		{"afternoon peak", offPeak, bj(14, 17, 59), false},
		{"evening, past midnight range", offPeak, bj(14, 18, 0), true},
		{"early morning", offPeak, bj(15, 8, 59), true},
		{"end is exclusive", offPeak, bj(15, 9, 0), false},
		{"weekend allowed", offPeak, bj(19, 10, 0), true},
		{"weekend not allowed", ProjectSettings{RetroWindows: []TimeRange{{"00:30", "08:30"}}}, bj(19, 10, 0), false},
		{"read in Beijing time from UTC", ProjectSettings{RetroWindows: []TimeRange{{"00:30", "08:30"}}}, time.Date(2026, 12, 14, 17, 0, 0, 0, time.UTC), true},
		{"start == end is all day", ProjectSettings{RetroWindows: []TimeRange{{"03:00", "03:00"}}}, bj(14, 15, 0), true},
	} {
		if got := c.s.RetroAllowed(c.at); got != c.want {
			t.Errorf("%s: RetroAllowed(%v) = %v, want %v", c.name, c.at, got, c.want)
		}
	}
}
