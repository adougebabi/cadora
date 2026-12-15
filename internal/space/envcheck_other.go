//go:build !unix

package space

func diskFree(string) int64 { return -1 }

func tmpExec(string) error { return nil }
