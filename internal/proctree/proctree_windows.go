//go:build windows

package proctree

import (
	"context"
	"errors"
	"os/exec"
	"sync"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Run runs cmd to completion like cmd.Run, in a Job Object created with
// JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, and ends every process in the job when
// ctx is done: MinGit's git\cmd\git.exe is a launcher that starts
// ucrt64\bin\git.exe, and killing the launcher alone would leave the real git
// running. Closing the job after Wait also ends any descendant still alive, so
// nothing outlives the run.
//
// The process starts suspended and is resumed only once it is in the job, so
// it cannot start a child outside it. Run watches ctx itself until Wait
// returns: os/exec stops watching once the process exits, and a descendant
// still holding stdout or stderr open would otherwise keep Wait draining the
// pipes after a cancel. If the job can't be created or assigned the run goes
// on without one and cancelling kills the process alone (cmd.Cancel).
func Run(ctx context.Context, cmd *exec.Cmd) error {
	job, err := newJob()
	if err != nil {
		return cmd.Run()
	}
	defer windows.CloseHandle(job)

	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.CreationFlags |= windows.CREATE_SUSPENDED
	// os/exec calls Cancel when ctx is done before the process exits, and
	// reports ctx's error for it; once the process is in the job, Cancel ends
	// the whole job rather than the process alone.
	var mu sync.Mutex
	inJob := false
	if cancel := cmd.Cancel; cancel != nil {
		cmd.Cancel = func() error {
			mu.Lock()
			defer mu.Unlock()
			if !inJob {
				return cancel()
			}
			return windows.TerminateJobObject(job, 1)
		}
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	pid := uint32(cmd.Process.Pid)
	mu.Lock()
	inJob = assignProcess(job, pid) == nil
	mu.Unlock()
	if err := resumeProcess(pid); err != nil {
		cmd.Process.Kill()
		cmd.Wait()
		return err
	}
	if !inJob {
		return cmd.Wait()
	}

	done := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		select {
		case <-ctx.Done():
			windows.TerminateJobObject(job, 1)
		case <-done:
		}
	}()
	err = cmd.Wait()
	close(done)
	wg.Wait()
	return err
}

func newJob() (windows.Handle, error) {
	job, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0, err
	}
	info := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{}
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if _, err := windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation,
		uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		windows.CloseHandle(job)
		return 0, err
	}
	return job, nil
}

func assignProcess(job windows.Handle, pid uint32) error {
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, pid)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(h)
	return windows.AssignProcessToJobObject(job, h)
}

// resumeProcess resumes the threads of a process started with
// CREATE_SUSPENDED (just its primary thread): os/exec keeps the thread
// handle CreateProcess returned to itself, so the thread is found by pid.
func resumeProcess(pid uint32) error {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snap)
	entry := windows.ThreadEntry32{Size: uint32(unsafe.Sizeof(windows.ThreadEntry32{}))}
	resumed := false
	for err = windows.Thread32First(snap, &entry); err == nil; err = windows.Thread32Next(snap, &entry) {
		if entry.OwnerProcessID != pid {
			continue
		}
		th, openErr := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, entry.ThreadID)
		if openErr != nil {
			return openErr
		}
		_, resumeErr := windows.ResumeThread(th)
		windows.CloseHandle(th)
		if resumeErr != nil {
			return resumeErr
		}
		resumed = true
	}
	if !errors.Is(err, windows.ERROR_NO_MORE_FILES) {
		return err
	}
	if !resumed {
		return errors.New("proctree: the started process has no thread to resume")
	}
	return nil
}
