//go:build windows

package proctree

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"golang.org/x/sys/windows"
)

// TestMain doubles as the process tree the tests start: the test binary
// re-executes itself as a parent that starts a child, both just sleeping.
func TestMain(m *testing.M) {
	switch os.Getenv("PROCTREE_HELPER") {
	case "parent":
		child := exec.Command(os.Args[0])
		child.Env = append(os.Environ(), "PROCTREE_HELPER=child")
		if err := child.Start(); err != nil {
			os.Exit(2)
		}
		pid := strconv.Itoa(child.Process.Pid)
		if err := os.WriteFile(os.Getenv("PROCTREE_PIDFILE"), []byte(pid), 0o600); err != nil {
			os.Exit(2)
		}
		time.Sleep(time.Minute)
		os.Exit(0)
	case "child":
		time.Sleep(time.Minute)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func TestCancelKillsDescendants(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0])
	cmd.Env = append(os.Environ(), "PROCTREE_HELPER=parent", "PROCTREE_PIDFILE="+pidFile)
	cmd.WaitDelay = 5 * time.Second
	done := make(chan error, 1)
	go func() { done <- Run(cmd) }()

	var pid uint32
	for deadline := time.Now().Add(20 * time.Second); pid == 0; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the helper never reported its child")
		}
		if b, err := os.ReadFile(pidFile); err == nil {
			if n, err := strconv.Atoi(string(b)); err == nil {
				pid = uint32(n)
			}
		}
	}
	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
	if err != nil {
		t.Fatalf("the child isn't running before the cancel: %v", err)
	}
	defer windows.CloseHandle(h)

	cancel()
	select {
	case <-done:
	case <-time.After(20 * time.Second):
		t.Fatal("Run didn't return after the cancel")
	}
	if ev, _ := windows.WaitForSingleObject(h, 10000); ev != windows.WAIT_OBJECT_0 {
		t.Fatalf("the child survived the cancel (wait result %d)", ev)
	}
}
