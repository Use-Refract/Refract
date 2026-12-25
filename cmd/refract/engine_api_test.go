package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ponytojas/Refract/internal/access"
	"github.com/ponytojas/Refract/internal/auth"
	"github.com/ponytojas/Refract/internal/compile"
	"github.com/ponytojas/Refract/internal/engine"
	"github.com/ponytojas/Refract/internal/projects"
	"github.com/ponytojas/Refract/internal/store"
)

func TestProjectEngineAPI(t *testing.T) {
	dir := t.TempDir()
	db, err := store.Open(filepath.Join(dir, "t.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	svc := &projects.Service{DB: db, Dir: filepath.Join(dir, "projects"), Limits: projects.DefaultLimits}
	engines := &compile.Engines{Tectonic: &compile.Tectonic{Bin: "/nonexistent/tectonic"}}
	mux := http.NewServeMux()
	rt := &router{mux: mux, acc: &access.Checker{DB: db}}
	(&projectsAPI{svc: svc, engines: engines}).routes(rt)
	(&compileAPI{svc: svc, runner: &compile.Runner{Compiler: &compile.Queue{Next: engines, Workers: 1}}}).routes(rt)

	ctx := auth.WithUser(context.Background(), auth.User{ID: "ana"})
	p, err := svc.Create(ctx, "Paper")
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.WriteFile(ctx, p.ID, "main.tex", strings.NewReader(`\documentclass{article}`)); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetMainFile(ctx, p.ID, "main.tex"); err != nil {
		t.Fatal(err)
	}
	type answer struct {
		Name   string
		Engine string
		Error  json.RawMessage
	}
	do := func(method, path, body string) (int, answer) {
		t.Helper()
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, httptest.NewRequest(method, "/api/projects/"+p.ID+path, strings.NewReader(body)).WithContext(ctx))
		var a answer
		json.Unmarshal(w.Body.Bytes(), &a)
		return w.Code, a
	}

	if code, a := do("PATCH", "", `{"engine":"tectonic"}`); code != http.StatusOK || a.Engine != "tectonic" {
		t.Errorf("tectonic: %d %+v", code, a)
	}
	// Refused changes save nothing, not even the rest of the request.
	if code, _ := do("PATCH", "", `{"name":"Renamed","engine":"plain"}`); code != http.StatusBadRequest {
		t.Errorf("unknown engine: %d, want 400", code)
	}
	if code, a := do("PATCH", "", `{"name":"Renamed","engine":"pdflatex"}`); code != http.StatusConflict || !strings.Contains(string(a.Error), `"engine_unavailable"`) {
		t.Errorf("engine this installation lacks: %d %s, want 409 engine_unavailable", code, a.Error)
	}
	if got, err := svc.Get(ctx, p.ID); err != nil || got.Name != "Paper" || got.Engine != engine.Tectonic {
		t.Errorf("after the refused changes: %+v, %v", got, err)
	}

	// A project that already has it (data from another installation) doesn't
	// compile with something else.
	if err := svc.SetEngine(ctx, p.ID, engine.PDFLaTeX); err != nil {
		t.Fatal(err)
	}
	if code, a := do("POST", "/compile", ""); code != http.StatusConflict || !strings.Contains(string(a.Error), `"engine_unavailable"`) {
		t.Errorf("compile: %d %s, want 409 engine_unavailable", code, a.Error)
	}
}
