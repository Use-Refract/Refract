package compile

import (
	"context"
	"errors"
	"fmt"

	"github.com/ponytojas/Refract/internal/engine"
)

// Engine is the program that turns a project's sources into a PDF.
type Engine = engine.ID

const EngineTectonic = engine.Tectonic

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

// Has reports whether jobs for id can be compiled here.
func (e *Engines) Has(id Engine) bool { return id == EngineTectonic && e.Tectonic != nil }

func (e *Engines) Compile(ctx context.Context, j Job) (*Result, error) {
	if !e.Has(j.Engine) {
		return nil, fmt.Errorf("%w: %q", ErrEngineUnavailable, j.Engine)
	}
	return e.Tectonic.Compile(ctx, j.Dir, j.MainFile)
}
