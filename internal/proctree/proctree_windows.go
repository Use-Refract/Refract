//go:build windows

package proctree

import (
	"os/exec"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Run runs cmd to completion like cmd.Run, in a Job Object created with
// JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE. If cmd was made with exec.CommandContext
// (cmd.Cancel is set), cancelling terminates every process in the job: MinGit's
// git\cmd\git.exe is a launcher that starts ucrt64\bin\git.exe, and killing
// the launcher alone would leave the real git running. Closing the job after
// Wait also ends any descendant still alive, so nothing outlives the run.
//
// The job is assigned right after Start, so there is a short window in which
// the new process can start a child that is not in the job. Both programs we
// run (tectonic, git) spend that time loading, not spawning, and avoiding the
// window would need CREATE_SUSPENDED and resuming the primary thread by hand,
// which os/exec doesn't expose. If assigning fails the run goes on without a
// job and cancelling kills the process alone, as before.
func Run(cmd *exec.Cmd) error {
	job, err := newJob()
	if err != nil {
		return cmd.Run()
	}
	defer windows.CloseHandle(job)

	var mu sync.Mutex
	assigned, cancelled := false, false
	if cancel := cmd.Cancel; cancel != nil {
		cmd.Cancel = func() error {
			mu.Lock()
			defer mu.Unlock()
			cancelled = true
			if !assigned {
				return cancel() // Run terminates the job once it is assigned
			}
			return windows.TerminateJobObject(job, 1)
		}
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	mu.Lock()
	if assignProcess(job, uint32(cmd.Process.Pid)) == nil {
		assigned = true
		if cancelled {
			windows.TerminateJobObject(job, 1)
		}
	}
	mu.Unlock()
	return cmd.Wait()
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
