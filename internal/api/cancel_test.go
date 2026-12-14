package api_test

import "testing"

func TestTaskCancellationReason(t *testing.T) {
	c := queueClient(t)
	for _, tc := range []struct{ body, want string }{
		{`{"reason":" 改用二次元分层头像 "}`, "改用二次元分层头像"},
		{"", "用户主动取消"},
	} {
		code, task, _ := c.do("POST", "/api/v1/projects/demo/tasks", `{"title":"头像","bot":"demo-dev-1"}`)
		if code != 200 {
			t.Fatal(code, task)
		}
		path := "/api/v1/tasks/" + task["id"].(string)
		if code, res, _ := c.do("POST", path+"/actions/cancel", tc.body); code != 200 {
			t.Fatal(code, res)
		}
		code, got, _ := c.do("GET", path, "")
		if code != 200 || got["state"] != "canceled" || got["parkedReason"] != tc.want {
			t.Fatal(code, got)
		}
	}
}
