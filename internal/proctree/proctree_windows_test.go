//go:build windows

package proctree

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
	"unsafe"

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
	case "launcher":
		// Like MinGit's git.exe: start the real program on the same stdout
		// and exit first, leaving it holding the pipe open.
		child := exec.Command(os.Args[0])
		child.Env = append(os.Environ(), "PROCTREE_HELPER=child")
		child.Stdout, child.Stderr = os.Stdout, os.Stderr
		if err := child.Start(); err != nil {
			os.Exit(2)
		}
		if err := os.WriteFile(os.Getenv("PROCTREE_PIDFILE"), []byte(strconv.Itoa(child.Process.Pid)), 0o600); err != nil {
			os.Exit(2)
		}
		os.Exit(0)
	case "injob":
		// The job this process belongs to, queried before anything else runs.
		var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
		err := windows.QueryInformationJobObject(0, windows.JobObjectExtendedLimitInformation,
			uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
		if err != nil || info.BasicLimitInformation.LimitFlags&windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE == 0 {
			os.Exit(3)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// waitForPid reads the pid a helper wrote to pidFile.
func waitForPid(t *testing.T, pidFile string) uint32 {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); ; time.Sleep(50 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the helper never reported its child")
		}
		if b, err := os.ReadFile(pidFile); err == nil {
			if n, err := strconv.Atoi(string(b)); err == nil {
				return uint32(n)
			}
		}
	}
}

func TestProcessIsInTheJobBeforeItRuns(t *testing.T) {
	cmd := exec.Command(os.Args[0])
	cmd.Env = append(os.Environ(), "PROCTREE_HELPER=injob")
	if err := Run(context.Background(), cmd); err != nil {
		t.Fatalf("the process ran outside the job: %v", err)
	}
}

// The launcher exits first and its child keeps stdout open, so Wait is still
// draining the pipe when the cancel comes; no WaitDelay bounds it.
func TestCancelWhileAnOrphanHoldsTheOutput(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0])
	cmd.Env = append(os.Environ(), "PROCTREE_HELPER=launcher", "PROCTREE_PIDFILE="+pidFile)
	var out bytes.Buffer
	cmd.Stdout = &out
	done := make(chan error, 1)
	go func() { done <- Run(ctx, cmd) }()

	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, waitForPid(t, pidFile))
	if err != nil {
		t.Fatalf("the child isn't running before the cancel: %v", err)
	}
	defer windows.CloseHandle(h)
	select {
	case err := <-done:
		t.Fatalf("Run returned while the child still held stdout: %v", err)
	case <-time.After(time.Second): // the launcher has exited; Wait is draining
	}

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

func TestCancelKillsDescendants(t *testing.T) {
	pidFile := filepath.Join(t.TempDir(), "child.pid")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	cmd := exec.CommandContext(ctx, os.Args[0])
	cmd.Env = append(os.Environ(), "PROCTREE_HELPER=parent", "PROCTREE_PIDFILE="+pidFile)
	cmd.WaitDelay = 5 * time.Second
	done := make(chan error, 1)
	go func() { done <- Run(ctx, cmd) }()

	h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, waitForPid(t, pidFile))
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
