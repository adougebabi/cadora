package store

import (
	"database/sql"
	"fmt"
	"time"
)

// An access check is answered by the space: it is asked at its next hello and reports later. A space that
// is gone, stuck or slow never would, so every request has a deadline, after which ProjectChecks itself
// says what went wrong (T-928). The conclusion is worked out from the recorded request time, so it is the
// same after a reload or a server restart, and an answer that arrives late replaces it.

// The timeout for an access check: people are promised a conclusion within a minute, so it cannot be set
// higher than MaxCheckTimeout (the page needs a few seconds to pick the conclusion up).
const (
	DefaultCheckTimeout = 50 * time.Second
	MinCheckTimeout     = 5 * time.Second
	MaxCheckTimeout     = 55 * time.Second
)

// SetCheckTimeout sets the timeout (0: the default), kept between MinCheckTimeout and MaxCheckTimeout.
// It returns the value in force.
func (s *Store) SetCheckTimeout(d time.Duration) time.Duration {
	s.CheckTimeout = d
	return s.checkTimeout()
}

func (s *Store) checkTimeout() time.Duration {
	if s.CheckTimeout <= 0 {
		return DefaultCheckTimeout
	}
	return min(max(s.CheckTimeout, MinCheckTimeout), MaxCheckTimeout)
}

// CheckFailure is why a check ended without an answer from the space.
type CheckFailure struct {
	Code    string `json:"code"` // removed, offline, disabled, no_version, not_picked, no_result
	Message string `json:"message"`
}

// checkFailure concludes a pending check, or returns nil while the space may still answer in time.
// picked: the space was handed this request.
func checkFailure(c ProjectCheck, version string, picked bool) *CheckFailure {
	switch c.SpaceState {
	case "removed":
		return &CheckFailure{"removed", "这台空间已被移除，没法检查。请在项目设置里换一台空间。"}
	case "offline":
		return &CheckFailure{"offline", "节点无响应：这台空间已离线。请确认机器和空间程序在运行，上线后会自动检查。"}
	}
	if c.WaitedMs < c.TimeoutMs {
		return nil
	}
	seconds := c.TimeoutMs / 1000
	switch {
	case c.SpaceState == "disabled":
		return &CheckFailure{"disabled", "这台空间已停用，没有执行检查。启用后再重试。"}
	case picked:
		return &CheckFailure{"no_result", fmt.Sprintf("检查超时：节点已开始检查，但 %d 秒内没有返回结果。结果送到后会自动更新，也可以重试。", seconds)}
	case version == "":
		return &CheckFailure{"no_version", "版本信息缺失：节点没有上报程序版本，可能没有正常启动。请重启空间程序后重试。"}
	}
	return &CheckFailure{"not_picked", fmt.Sprintf("节点无响应：%d 秒内没有领取检查。请确认空间程序在运行，然后重试。", seconds)}
}

// requestChecks asks the project's spaces (or only spaceID) to check access again at their next hello and
// starts the timeout. Spaces that never checked the project get a record too, so their wait also ends.
func requestChecks(tx *sql.Tx, projectID, spaceID string, now int64) error {
	p, err := projectTx(tx, projectID)
	if err != nil {
		return err
	}
	for _, id := range projectSpaces(tx, projectID, p.Settings) {
		if spaceID != "" && id != spaceID {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO project_checks(project_id, space_id, requested) SELECT ?, id, ? FROM spaces WHERE id=?
			ON CONFLICT(project_id, space_id) DO UPDATE SET stale=1, asked=0, requested=excluded.requested`, projectID, now, id); err != nil {
			return err
		}
	}
	return nil
}

// RecheckProject asks the project's spaces to check again at their next hello; spaceID narrows it to one.
func (s *Store) RecheckProject(projectID, spaceID string) error {
	p, err := s.Project(projectID)
	if err != nil {
		return err
	}
	if spaceID != "" && !contains(projectSpaces(s.db, projectID, p.Settings), spaceID) {
		return notFound("space", spaceID)
	}
	return s.write([]string{TopicProjects}, func(tx *sql.Tx) error {
		return requestChecks(tx, projectID, spaceID, s.now())
	})
}
