package processes

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"syscall"
	"time"
)

// Reap returns the number of distinct PIDs signaled in fully stopped launches per task.
func (s Snapshot) Reap(states map[string]string) map[string]int {
	counts := map[string]int{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	for task, procs := range s {
		state := states[task]
		for _, p := range procs {
			wg.Go(func() {
				switch state {
				case "done", "failed", "canceled":
					if count, err := p.stop(state); err != nil {
						log.Printf("cleanup task=%s: %v", task, err)
					} else if count > 0 {
						mu.Lock()
						counts[task] += count
						mu.Unlock()
					}
				default:
					if err := p.refresh(false); err != nil {
						log.Printf("refresh processes %s: %v", task, err)
					}
				}
			})
		}
	}
	wg.Wait()
	return counts
}

// Stop is also used for explicit run cancellation and verification teardown.
func (p *Process) Stop(reason string) {
	if p.task == "" {
		_ = syscall.Kill(-p.record.PID, syscall.SIGKILL)
		return
	}
	if _, err := p.stop(reason); err != nil {
		log.Printf("cleanup task=%s: %v", p.task, err)
	}
}

func (p *Process) stop(reason string) (int, error) {
	dir := filepath.Join(p.root, p.task)
	f, err := os.OpenFile(filepath.Join(dir, "cleanup.log"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0600)
	if err != nil {
		// An unwritable audit file must not hang a caller waiting for a timeout.
		log.Printf("cleanup task=%s: %v; using node log", p.task, err)
	} else {
		defer f.Close()
	}
	deadline := time.Now().Add(3 * time.Second)
	sent := map[int]syscall.Signal{}
	known := p.known
	for {
		live, err := members(p.record, known, false)
		known = live
		if err != nil {
			return 0, err
		}
		if len(live) == 0 {
			return len(sent), p.refresh(false)
		}
		sig, name := syscall.SIGTERM, "TERM"
		if time.Now().After(deadline) {
			sig, name = syscall.SIGKILL, "KILL"
		}
		for _, r := range live {
			if sent[r.PID] == sig {
				continue
			}
			proc, err := os.FindProcess(r.PID)
			if err != nil {
				return 0, err
			}
			// Recheck after opening the process handle (pidfd on Linux).
			if !matches(r) {
				proc.Release()
				continue
			}
			line := fmt.Sprintf("%s task=%s pid=%d reason=%s signal=%s\n", time.Now().UTC().Format(time.RFC3339Nano), p.task, r.PID, reason, name)
			if f == nil {
				log.Print(line)
			} else if _, writeErr := f.WriteString(line); writeErr != nil {
				log.Printf("%v: %s", writeErr, line)
			}
			err = proc.Signal(sig)
			proc.Release()
			if err != nil && !errors.Is(err, os.ErrProcessDone) && !errors.Is(err, syscall.ESRCH) {
				return 0, err
			}
			if err == nil {
				sent[r.PID] = sig
			}
		}
		if time.Now().After(deadline.Add(time.Second)) {
			return 0, fmt.Errorf("processes still present after KILL")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
