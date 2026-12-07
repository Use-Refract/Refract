//go:build windows

package siwc

import (
	"errors"
	"syscall"
)

// wsaeAddrInUse is WSAEADDRINUSE: Windows reports it, not syscall.EADDRINUSE
// (which Go defines with a made-up value there).
const wsaeAddrInUse = syscall.Errno(10048)

func addrInUse(err error) bool {
	return errors.Is(err, wsaeAddrInUse) || errors.Is(err, syscall.EADDRINUSE)
}
