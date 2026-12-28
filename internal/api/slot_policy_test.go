package api_test

import (
	"testing"
	"time"
)

func TestSlotPolicyHTTP(t *testing.T) {
	c := setup(t)
	c.login()
	code, body, _ := c.do("GET", "/api/v1/slot-policy", "")
	if code != 200 || body["projectFair"] != true {
		t.Fatalf("default policy = %d %#v", code, body)
	}
	if code, _, _ := c.do("PATCH", "/api/v1/slot-policy", `{"projectFair":false}`); code != 200 {
		t.Fatalf("save policy = %d", code)
	}
	if code, body, _ := c.do("GET", "/api/v1/slot-policy", ""); code != 200 || body["projectFair"] != false {
		t.Fatalf("saved policy = %d %#v", code, body)
	}
	if code, _, _ := c.do("PATCH", "/api/v1/slot-policy", `{"projectFair":"bad"}`); code != 400 {
		t.Fatalf("invalid policy = %d", code)
	}
}

func TestSlotOverrideHoursHTTP(t *testing.T) {
	c := setup(t)
	c.login()
	code, created, _ := c.do("POST", "/api/v1/slot-overrides", `{"projectId":"mist-tide"}`)
	if code != 200 {
		t.Fatalf("default override = %d %#v", code, created)
	}
	createdAt, _ := created["created"].(float64)
	until, _ := created["until"].(float64)
	if time.Duration(int64(until-createdAt))*time.Millisecond != 4*time.Hour {
		t.Fatalf("default duration = %v", time.Duration(int64(until-createdAt))*time.Millisecond)
	}
	if code, _, _ := c.do("POST", "/api/v1/slot-overrides", `{"projectId":"mist-tide","hours":0}`); code != 400 {
		t.Fatalf("zero hours = %d", code)
	}
}

func TestSlotOverrideLifecycleHTTP(t *testing.T) {
	c := setup(t)
	c.login()
	code, created, _ := c.do("POST", "/api/v1/slot-overrides", `{"projectId":"mist-tide","hours":1}`)
	if code != 200 {
		t.Fatalf("create override = %d %#v", code, created)
	}
	id := int64(created["id"].(float64))
	if code, _, _ := c.do("POST", "/api/v1/slot-overrides", `{"projectId":"mist-tide"}`); code != 409 {
		t.Fatalf("duplicate override = %d", code)
	}
	if code, _, _ := c.do("DELETE", "/api/v1/slot-overrides/"+itoa(id), ""); code != 200 {
		t.Fatalf("revoke override = %d", code)
	}
	if code, body, _ := c.do("GET", "/api/v1/slot-policy", ""); code != 200 || len(body["overrides"].([]any)) != 0 {
		t.Fatalf("active overrides after revoke = %d %#v", code, body)
	}
}

func itoa(v int64) string {
	const digits = "0123456789"
	if v == 0 {
		return "0"
	}
	b := make([]byte, 0, 20)
	for v > 0 {
		b = append([]byte{digits[v%10]}, b...)
		v /= 10
	}
	return string(b)
}
