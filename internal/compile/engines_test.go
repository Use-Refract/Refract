package compile

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestEnginesRefuseWhatTheyDoNotHave(t *testing.T) {
	dir := t.TempDir()
	write(t, dir, "main.tex", "\\documentclass{article}\\begin{document}x\\end{document}\n")
	all := &Engines{Tectonic: &Tectonic{Bin: "/nonexistent/tectonic", Timeout: time.Second}}
	for _, engine := range []Engine{"", "pdflatex", "Tectonic"} {
		if _, err := all.Compile(context.Background(), Job{Dir: dir, MainFile: "main.tex", Engine: engine}); !errors.Is(err, ErrEngineUnavailable) {
			t.Errorf("engine %q: %v, want ErrEngineUnavailable", engine, err)
		}
	}
	if _, err := (&Engines{}).Compile(context.Background(), Job{Dir: dir, MainFile: "main.tex", Engine: EngineTectonic}); !errors.Is(err, ErrEngineUnavailable) {
		t.Errorf("without Tectonic: %v, want ErrEngineUnavailable", err)
	}
	// Tectonic's jobs reach it: the error is about the missing program.
	if _, err := all.Compile(context.Background(), Job{Dir: dir, MainFile: "main.tex", Engine: EngineTectonic}); err == nil || errors.Is(err, ErrEngineUnavailable) {
		t.Errorf("Tectonic's job: %v, want its own error", err)
	}
}

// seen keeps the job it was given.
type seen struct{ job Job }

func (s *seen) Compile(_ context.Context, j Job) (*Result, error) {
	s.job = j
	return &Result{OK: true}, nil
}

func TestTheJobReachesTheCompilerUnchanged(t *testing.T) {
	want := Job{Dir: "/p", MainFile: "sub/main.tex", Engine: "pdflatex"}
	last := &seen{}
	r := &Runner{Compiler: &Queue{Next: last, Workers: 1}}
	if _, err := r.Compile(context.Background(), "p", want); err != nil {
		t.Fatal(err)
	}
	if last.job != want {
		t.Fatalf("got %+v, want %+v", last.job, want)
	}
}
