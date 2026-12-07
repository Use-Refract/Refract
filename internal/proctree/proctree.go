// Package proctree runs a command so that cancelling it ends the whole tree
// of processes it started, not only the process Refract launched.
//
// On Unix the callers put the command in its own process group (compile does,
// see its procgroup_unix.go) and Run is plain cmd.Run. On Windows Run puts the
// process in a Job Object that kills its members when cancelled or closed.
package proctree
