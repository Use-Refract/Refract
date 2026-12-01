//go:build !windows

package proctree

import "os/exec"

// Run runs cmd to completion like cmd.Run. Process groups, where they exist,
// are the caller's business.
func Run(cmd *exec.Cmd) error { return cmd.Run() }
