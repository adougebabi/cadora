package engine

import "testing"

// The tool calls the permission mode refused come back with the result, once each.
func TestClaudeResultReadsPermissionDenials(t *testing.T) {
	p := &claudeParser{events: make(chan Event, 10)}
	p.line(`{"type":"result","is_error":false,"result":"没写出方案","permission_denials":[` +
		`{"tool_name":"Bash","tool_use_id":"a","tool_input":{"command":"pnpm test"}},` +
		`{"tool_name":"Bash","tool_use_id":"b","tool_input":{"command":"pnpm test"}},` +
		`{"tool_name":"Write","tool_use_id":"c","tool_input":{"file_path":"/repo/x.go"}}]}`)
	got := p.result().Denied
	if len(got) != 2 || got[0] != "Bash(pnpm test)" || got[1] != "Write(/repo/x.go)" {
		t.Fatalf("denied = %v", got)
	}
}
