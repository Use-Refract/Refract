package compile

import (
	"context"
	"errors"
	"fmt"
)

// Engine is the program that turns a project's sources into a PDF.
type Engine string

// EngineTectonic is the default: XeTeX with its own package bundle.
const EngineTectonic Engine = "tectonic"

// ErrEngineUnavailable means this installation can't compile with the engine
// asked for. Nothing else is used in its place: another engine can give a
// different document.
var ErrEngineUnavailable = errors.New("this LaTeX engine is not available")

// Job is one compile: MainFile (project-relative) inside the project folder Dir,
// with Engine. Engine is always set: a job without one is refused, so a caller
// that forgets it can't silently compile with the wrong engine.
type Job struct {
	Dir      string
	MainFile string
	Engine   Engine
}

// Engines is the Compiler that hands each job to its engine.
type Engines struct {
	Tectonic *Tectonic
}

func (e *Engines) Compile(ctx context.Context, j Job) (*Result, error) {
	if j.Engine == EngineTectonic && e.Tectonic != nil {
		return e.Tectonic.Compile(ctx, j.Dir, j.MainFile)
	}
	return nil, fmt.Errorf("%w: %q", ErrEngineUnavailable, j.Engine)
}
