//go:build !unix

package compile

import "os/exec"

// ownProcessGroup: no process groups here. On Windows proctree.Run, which
// compile uses to run tectonic, puts the run in a Job Object instead.
func ownProcessGroup(*exec.Cmd) {}

func cpuLimited(*exec.ExitError) bool { return false }
