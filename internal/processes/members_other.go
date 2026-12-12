//go:build !linux

package processes

import (
	"os"
	"os/exec"
	"strconv"
	"strings"
)

// BSD ps -E includes the inherited environment. Never persist its contents.
func members(root entry, _ []entry, _ bool) ([]entry, error) {
	data, err := exec.Command("ps", "-A", "-E", "-ww", "-o", "pid=,ppid=,comm=,command=").Output()
	if err != nil {
		return nil, err
	}
	var live []entry
	for _, line := range strings.Split(string(data), "\n") {
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		for _, word := range fields[3:] {
			if word != marker+root.Token {
				continue
			}
			r := root
			r.PID, _ = strconv.Atoi(fields[0])
			if r.PID <= 1 || r.PID == os.Getpid() {
				break
			}
			r.Parent, _ = strconv.Atoi(fields[1])
			if r.PID != root.PID {
				r.Command = fields[2]
			}
			live = append(live, r)
			break
		}
	}
	return live, nil
}

func matches(r entry) bool {
	live, _ := members(r, nil, false)
	for _, p := range live {
		if p.PID == r.PID {
			return true
		}
	}
	return false
}

func identify(*entry) {}
