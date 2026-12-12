package processes

import (
	"bytes"
	"os"
	"strconv"
	"strings"
)

var bootID = func() string {
	b, _ := os.ReadFile("/proc/sys/kernel/random/boot_id")
	return strings.TrimSpace(string(b))
}()

// starttime is field 22. A command name can itself contain spaces and ')'.
func inspect(pid int) (session, parent int, birth string) {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
	if err != nil {
		return
	}
	fields := strings.Fields(string(raw[bytes.LastIndexByte(raw, ')')+1:]))
	if len(fields) < 20 || fields[0] == "Z" || fields[0] == "X" {
		return
	}
	parent, _ = strconv.Atoi(fields[1])
	session, _ = strconv.Atoi(fields[3])
	birth = bootID + ":" + fields[19]
	return
}

func identify(r *entry) {
	_, _, r.Birth = inspect(r.PID)
}

func matches(r entry) bool {
	_, _, birth := inspect(r.PID)
	return birth != "" && birth == r.Birth
}

func marked(pid int, token string) bool {
	raw, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/environ")
	return err == nil && bytes.Contains(append([]byte{0}, raw...), []byte("\x00"+marker+token+"\x00"))
}

// Only a process inside a session can join one of its groups. Follow the
// independent session even through env -i. For children that call setsid
// themselves (e.g. Playwright), require the launch marker.
func members(root entry, known []entry, justExited bool) ([]entry, error) {
	dirs, err := os.ReadDir("/proc")
	if err != nil {
		return nil, err
	}
	sessions := map[int]bool{}
	for _, r := range known {
		sid, _, birth := inspect(r.PID)
		if sid > 1 && birth == r.Birth && sid == root.Leader {
			sessions[sid] = true
		}
	}
	// Wait just reaped our own session leader. Its ID stays reserved as
	// long as a child remains in the session. Never infer this on restart.
	if justExited {
		if _, err := os.Stat("/proc/" + strconv.Itoa(root.Leader)); os.IsNotExist(err) {
			sessions[root.Leader] = true
		}
	}
	var live []entry
	for _, d := range dirs {
		pid, err := strconv.Atoi(d.Name())
		if err != nil || pid <= 1 || pid == os.Getpid() {
			continue
		}
		sid, parent, birth := inspect(pid)
		if birth == "" || (!sessions[sid] && !marked(pid, root.Token)) {
			continue
		}
		r := root
		r.PID, r.Parent, r.Birth = pid, parent, birth
		if pid != root.PID {
			cmd, _ := os.ReadFile("/proc/" + d.Name() + "/cmdline")
			r.Command = string(bytes.ReplaceAll(bytes.TrimRight(cmd, "\x00"), []byte{0}, []byte{' '}))
		}
		live = append(live, r)
	}
	return live, nil
}
