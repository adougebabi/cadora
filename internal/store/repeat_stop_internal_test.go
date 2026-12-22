package store

import "testing"

func TestFailureFingerprintIgnoresIDsAndNumbers(t *testing.T) {
	a := "开发没有完成：T-12 运行 R-345 在 3 分钟后退出：exit status 1 (commit 3f9a2c1d)"
	b := "开发没有完成：T-12 运行 R-351 在 7 分钟后退出：exit status 1 (commit 77e0b9a1)"
	if !sameFailure(a, b) {
		t.Fatalf("%q != %q", failureFingerprint(a), failureFingerprint(b))
	}
	if sameFailure(a, "开发没有完成：pnpm build 报类型错误") {
		t.Fatal("different failures compared equal")
	}
	if sameFailure("开发没有完成：", "开发没有完成：") {
		t.Fatal("an empty report is no repeat")
	}
}

func TestDeniedTools(t *testing.T) {
	if got := deniedTools("没写出方案\n被权限拦下的工具：Bash(pnpm test)、Bash(go vet)"); got != "Bash(pnpm test)、Bash(go vet)" {
		t.Fatalf("got %q", got)
	}
	if deniedTools("没写出方案") != "" {
		t.Fatal("no refusal noted")
	}
}
