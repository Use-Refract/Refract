//go:build !windows

package proctree

import (
	"context"
	"os/exec"
)

// Run runs cmd to completion like cmd.Run. Process groups, where they exist,
// are the caller's business, and so is cancelling: exec.CommandContext.
func Run(_ context.Context, cmd *exec.Cmd) error { return cmd.Run() }
