package model

// CadoraIssue is the local record of a public Cadora issue submission.
type CadoraIssue struct {
	ID          string `json:"id"`
	ProjectID   string `json:"projectId"`
	Kind        string `json:"kind"`
	Area        string `json:"area"`
	Title       string `json:"title"`
	Body        string `json:"body"`
	Fields      string `json:"fields"`
	TaskID      string `json:"taskId,omitempty"`
	Source      string `json:"source"`
	Fingerprint string `json:"fingerprint,omitempty"`
	Repo        string `json:"repo"`
	State       string `json:"state"`
	Reviewed    bool   `json:"reviewed"`
	IssueNumber int    `json:"issueNumber"`
	IssueURL    string `json:"issueUrl"`
	IssueState  string `json:"issueState"`
	StateReason string `json:"stateReason"`
	SyncedAt    int64  `json:"syncedAt"`
	SyncError   string `json:"syncError"`
	ErrorCode   string `json:"errorCode"`
	Error       string `json:"error"`
	ErrorRaw    string `json:"errorRaw,omitempty"`
	Attempts    int    `json:"attempts"`
	ReportCount int    `json:"reportCount"`
	Created     int64  `json:"createdAt"`
	Updated     int64  `json:"updatedAt"`
}
