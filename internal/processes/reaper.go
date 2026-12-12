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

func (s Snapshot) Reap(states map[string]string) {
	var wg sync.WaitGroup
	for task, procs := range s {
		state := states[task]
		for _, p := range procs {
			wg.Go(func() {
				switch state {
				case "done", "failed", "canceled":
					p.Stop(state)
				default:
					if err := p.refresh(false); err != nil {
						log.Printf("refresh processes %s: %v", task, err)
					}
				}
			})
		}
	}
	wg.Wait()
}

// Stop is also used for explicit run cancellation and verification teardown.
func (p *Process) Stop(reason string) {
	if p.task == "" {
		_ = syscall.Kill(-p.record.PID, syscall.SIGKILL)
		return
	}
	if err := p.stop(reason); err != nil {
		log.Printf("cleanup task=%s: %v", p.task, err)
	}
}

func (p *Process) stop(reason string) error {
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
			return err
		}
		if len(live) == 0 {
			return p.refresh(false)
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
				return err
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
				return err
			}
			sent[r.PID] = sig
		}
		if time.Now().After(deadline.Add(time.Second)) {
			return fmt.Errorf("processes still present after KILL")
		}
		time.Sleep(50 * time.Millisecond)
	}
}
