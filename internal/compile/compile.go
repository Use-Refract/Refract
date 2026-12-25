// Package compile runs LaTeX builds. Callers use the Compiler interface: a Job
// names its engine, and Engines hands it over. Tectonic is the only one for now.
package compile

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/ponytojas/Refract/internal/fonts"
	"github.com/ponytojas/Refract/internal/proctree"
	"github.com/ponytojas/Refract/internal/tools"
)

// BuildDir is where output goes, inside the project (git-excluded).
const BuildDir = ".refract/build"

// Result is the outcome of one compile.
type Result struct {
	OK         bool      `json:"ok"` // no errors (a PDF may exist even when false)
	Problems   []Problem `json:"problems"`
	Output     string    `json:"output"` // Tectonic's stderr summary
	TimedOut   bool      `json:"timed_out"`
	CPULimit   bool      `json:"-"`          // TimedOut because the sandbox's CPU limit stopped it
	Superseded bool      `json:"superseded"` // cancelled: a newer compile of the same project, or the caller went away
	DurationMS int64     `json:"duration_ms"`
	PDF        string    `json:"pdf,omitempty"` // project-relative path of the PDF, when produced
	Downloads  Downloads `json:"downloads"`
}

// Compiler runs one compile.
type Compiler interface {
	Compile(ctx context.Context, j Job) (*Result, error)
}

// Tectonic runs the tectonic CLI.
type Tectonic struct {
	Bin      string // found by internal/tools if empty
	Bundle   string // pinned bundle URL; empty = Tectonic's default
	CacheDir string // TECTONIC_CACHE_DIR; empty = Tectonic's default
	Timeout  time.Duration
	Fonts    *fonts.Resolver // optional automatic family resolution; shared across builds
	Sandbox  *Sandbox        // run tectonic inside it; nil = run it directly
	Seed     *Seed           // already applied to CacheDir; restored when the cache is emptied
	// Biber and BiberTree come from tools.Biber. Biber is the tectonic-biber
	// Tectonic runs for biblatex; empty = none. BiberTree is the dedicated
	// bundled folder holding it and its Perl tree, or empty for an external
	// biber. In the sandbox the tree is mounted read-only and put on the PATH;
	// for an external biber only the executable is mounted (see sandbox.go).
	// Unsandboxed, BiberTree or else the folder of Biber leads the PATH.
	// Windows will also need a writable PAR_GLOBAL_TEMP for the PAR-packed biber
	// (set here and in the sandbox); macOS and Linux run an unpacked Perl tree.
	Biber     string
	BiberTree string
}

const maxOutput = 1 << 20

// biberPath puts the biber folder first on path, so Tectonic runs our
// tectonic-biber: the dedicated tree if any, else the executable's folder (an
// unsandboxed run has no isolation boundary to protect).
func biberPath(biber, tree, path string) string {
	dir := tree
	if dir == "" && biber != "" {
		dir = filepath.Dir(biber)
	}
	if dir == "" {
		return path
	}
	if path == "" {
		return dir
	}
	return dir + string(os.PathListSeparator) + path
}

// Compile builds mainFile (project-relative) inside projectDir.
func (t *Tectonic) Compile(ctx context.Context, projectDir, mainFile string) (*Result, error) {
	// tectonic runs in the main file's folder: a relative --outdir would point elsewhere.
	projectDir, err := filepath.Abs(projectDir)
	if err != nil {
		return nil, err
	}
	outDir := filepath.Join(projectDir, filepath.FromSlash(BuildDir))
	out, err := openOutDir(projectDir) // tectonic requires it to exist
	if err != nil {
		return nil, err
	}
	defer out.Close()
	if testHookOutDirOpened != nil {
		testHookOutDirOpened(projectDir)
	}
	if t.Seed != nil && t.CacheDir != "" {
		if err := t.Seed.Ensure(t.CacheDir); err != nil {
			slog.Warn("TeX seed not restored; Tectonic downloads what it needs", "err", err)
		}
	}
	base := path.Base(mainFile)
	stem := strings.TrimSuffix(base, path.Ext(base))
	runCtx, cancel := context.WithTimeout(ctx, t.Timeout)
	defer cancel()
	// Cancelling procCtx kills tectonic without counting as a timeout.
	procCtx, stopRun := context.WithCancel(runCtx)
	defer stopRun()
	setup := ""
	sourceDir := projectDir
	if t.Fonts != nil {
		setup, err = t.Fonts.Prepare(runCtx, projectDir, mainFile)
		if err != nil {
			if ctx.Err() != nil {
				return &Result{Superseded: true}, nil
			}
			if runCtx.Err() != nil {
				return &Result{TimedOut: true, Problems: []Problem{{Severity: "error", Kind: "error", Message: "Font preparation timed out."}}}, nil
			}
			return nil, err
		}
	}
	rewritten := pdftexRewrites(projectDir)
	staged := setup != "" || len(rewritten) > 0
	if staged {
		sourceDir, err = stageSource(projectDir, mainFile, setup, rewritten)
		if err != nil {
			return nil, err
		}
		defer os.RemoveAll(sourceDir)
	}
	// A log left by the previous build would report stale problems if this one dies early.
	removeIn(out, stem+".log")
	// continue-on-errors: like Prism and Overleaf, produce a PDF despite errors;
	// the errors are still reported and the build does not count as OK.
	args := []string{base, "--outdir", outDir, "--synctex", "--keep-logs", "--untrusted", "-Z", "continue-on-errors"}
	if t.Bundle != "" {
		args = append(args, "--bundle", t.Bundle)
	}

	workDir := filepath.Join(sourceDir, filepath.FromSlash(path.Dir(mainFile)))
	bin, err := t.bin()
	if err != nil {
		return nil, err
	}
	var cmd *exec.Cmd
	if t.Sandbox != nil {
		cmd, err = t.Sandbox.command(procCtx, sandboxJob{
			Tectonic: bin, Args: args, Bundle: t.Bundle, Cache: t.CacheDir,
			Project: projectDir, OutDir: outDir, Out: sandboxDir(out), WorkDir: workDir, Timeout: t.Timeout,
			Biber: t.Biber, BiberTree: t.BiberTree,
		})
		if err != nil {
			return nil, err
		}
	} else {
		cmd = exec.CommandContext(procCtx, bin, args...)
		cmd.Dir = workDir
		// A minimal environment: the document must not be able to \input
		// /proc/self/environ and read secrets like REFRACT_SECRET_KEY.
		cmd.Env = []string{"PATH=" + biberPath(t.Biber, t.BiberTree, os.Getenv("PATH")), "HOME=" + os.Getenv("HOME")}
		if t.CacheDir != "" {
			cmd.Env = append(cmd.Env, "TECTONIC_CACHE_DIR="+t.CacheDir)
		}
	}
	ownProcessGroup(cmd) // a timeout kills everything tectonic started
	cmd.WaitDelay = 2 * time.Second
	var stderr limitedBuffer
	var dl downloadState
	var dlMu sync.Mutex // one event at a time, reporter included
	report := reporterFrom(ctx)
	stopped := false
	onEvent := func(e Event) {
		dlMu.Lock()
		defer dlMu.Unlock()
		dl.add(e, time.Now())
		if report != nil {
			report(e)
		}
		if e.stops() && !dl.finishing {
			stopped = true
			stopRun() // before xdvipdfmx: the previous good PDF stays
		}
	}
	// Tectonic writes its notes ("downloading …", "Running xdvipdfmx") to
	// stdout and its warnings ("failure fetching …") to stderr. Both go to one
	// writer, so exec gives the child a single pipe for them and the lines
	// arrive in the order Tectonic wrote them: a failure is judged against the
	// stage it really happened in, not against whichever stream was read first.
	pw := &progressWriter{report: onEvent}
	both := io.MultiWriter(&stderr, pw)
	cmd.Stdout, cmd.Stderr = both, both

	// The previous build's PDF stays for the preview; this run's counts only if
	// it created or rewrote the file (a failed retry within the same second
	// would otherwise pass the coarse mtime check below with the old PDF).
	prevPDF, err := statIn(out, stem+".pdf")
	if err != nil {
		prevPDF = nil
	}
	start := time.Now()
	runErr := proctree.Run(procCtx, cmd)
	pw.close()
	dlMu.Lock()
	downloads, wasStopped := dl, stopped
	dlMu.Unlock()
	if staged {
		if err := restoreSyncPaths(out, stem+".synctex.gz", sourceDir, projectDir); err != nil {
			return nil, err
		}
	}
	res := &Result{DurationMS: time.Since(start).Milliseconds(), Output: stderr.String()}
	res.Downloads = Downloads{Missing: []string{}, Offline: downloads.offline}
	// A download cut off by the time limit, a newer compile or the early stop didn't finish.
	cutOff := ""
	if wasStopped || ctx.Err() != nil || runCtx.Err() != nil {
		cutOff = downloads.inProgress()
	}
	for f := range downloads.fetched {
		if f != cutOff && !slices.Contains(downloads.missing, f) {
			res.Downloads.Fetched++
		}
	}
	if downloads.missing != nil {
		res.Downloads.Missing = downloads.missing
	}
	switch {
	case ctx.Err() != nil:
		res.Superseded = true
	case runCtx.Err() != nil:
		res.TimedOut = true
	}
	var exitErr *exec.ExitError
	// An early stop for a failed download kills with SIGKILL too: not the CPU limit.
	if errors.As(runErr, &exitErr) && t.Sandbox != nil && cpuLimited(exitErr) && !res.Superseded && !res.TimedOut && !downloads.offline {
		res.TimedOut, res.CPULimit = true, true
	}
	if runErr != nil && !errors.As(runErr, &exitErr) && !res.TimedOut && !res.Superseded {
		return nil, runErr // tectonic missing, not a document problem
	}

	res.Output = dropFontconfigNoise(res.Output)
	res.Problems = parseStderr(res.Output)
	if log, err := readIn(out, stem+".log"); err == nil {
		res.Problems = append(res.Problems, parseLog(string(log))...)
	}
	if res.Downloads.Offline {
		res.Problems = dropDownloadNoise(res.Problems, res.Downloads.Missing)
		res.Problems = append([]Problem{{Severity: "error", Kind: "download", Message: downloadMessage(res.Downloads.Missing)}}, res.Problems...)
	}
	locate(res.Problems, projectDir, mainFile)

	res.OK = runErr == nil && !hasError(res.Problems)
	if fi, err := statIn(out, stem+".pdf"); err == nil && writtenSince(prevPDF, fi, start) &&
		!res.TimedOut && !res.Superseded && !res.Downloads.Offline {
		res.PDF = path.Join(BuildDir, stem+".pdf") // produced by this run, possibly with errors
	}
	if !res.OK && !hasError(res.Problems) {
		msg := "Compilation failed."
		if res.CPULimit {
			msg = "Compilation used too much CPU time and was stopped. Look for an infinite loop."
		} else if res.TimedOut && downloads.inProgress() != "" {
			// Tectonic announces a download but not its end: after a long
			// quiet spell it may still be a slow transfer, or TeX looping.
			res.Downloads.Interrupted = true
			msg = "Still downloading LaTeX packages when the time ran out. Compile again to continue; what was downloaded is kept."
			if !downloads.downloadingAt(time.Now()) {
				msg = "Compilation timed out after " + t.Timeout.String() + " while " + downloads.inProgress() + " may still have been downloading. Compile again to continue; what was downloaded is kept. If it times out again, look for an infinite loop."
			}
			res.Problems = append([]Problem{{Severity: "error", Kind: "download", Message: msg}}, res.Problems...)
			return res, nil
		} else if res.TimedOut {
			msg = "Compilation timed out after " + t.Timeout.String() + " and was stopped. Look for an infinite loop."
		} else if res.Superseded {
			msg = "Cancelled by a newer compile."
		}
		res.Problems = append([]Problem{{Severity: "error", Kind: "error", Message: msg}}, res.Problems...)
	}
	return res, nil
}

// downloadMessage explains a stop caused by the package server being out of reach.
func downloadMessage(missing []string) string {
	msg := "This document needs LaTeX files that Refract doesn't have yet, and the package server can't be reached. This is a network problem, not an error in your document."
	if len(missing) > 0 {
		msg += " Missing: " + strings.Join(missing, ", ") + "."
	}
	return msg
}

// ErrUnsafeBuildDir is returned when the project's build folder is a symbolic
// link or not a folder: the project has to be fixed before it can compile.
var ErrUnsafeBuildDir = errors.New("refusing to compile")

// OpenOutput opens name, a file the last compile wrote directly in the
// project's build folder, for reading, with the same checks the compiler
// applies: no part of the folder may be a symbolic link, and the file must be
// a regular file, not a link. Nothing is created. When the folder or the file
// doesn't exist, the error matches os.ErrNotExist.
func OpenOutput(projectDir, name string) (*os.File, error) {
	if name == "" || name == "." || name == ".." || strings.ContainsAny(name, `/\`) {
		return nil, &os.PathError{Op: "open", Path: name, Err: os.ErrInvalid}
	}
	dir, err := openBuildDir(projectDir, false)
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	return openIn(dir, name)
}

// testHookOutDirOpened, when set, runs once the build folder is open: tests
// use it to swap the folder for a symlink, as a concurrent git pull could.
var testHookOutDirOpened func(projectDir string)

// readIn reads name, a file directly in dir; a symlink is refused.
func readIn(dir *dirHandle, name string) ([]byte, error) {
	f, err := openIn(dir, name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return io.ReadAll(f)
}

// mtimeLag is how far behind time.Now() a file's modification time may be.
const mtimeLag = 100 * time.Millisecond

// writtenSince reports whether cur, found after a run that started at start,
// was written by that run; prev is the same file before it (nil: there was none).
// Coarse-mtime filesystems round down to the second, and the kernel stamps files
// from a clock that may lag time.Now() by a tick: a file written just after a
// second boundary can carry the second before. changed() still tells an old
// file from a new one.
func writtenSince(prev, cur os.FileInfo, start time.Time) bool {
	return !cur.ModTime().Before(start.Add(-mtimeLag).Truncate(time.Second)) && changed(prev, cur)
}

// changed reports whether cur is not the file prev described, unchanged.
func changed(prev, cur os.FileInfo) bool {
	return prev == nil || !os.SameFile(prev, cur) || !cur.ModTime().Equal(prev.ModTime()) || cur.Size() != prev.Size()
}

// statIn describes name, a file directly in dir; a symlink is refused.
func statIn(dir *dirHandle, name string) (os.FileInfo, error) {
	f, err := openIn(dir, name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	return f.Stat()
}

// dropFontconfigNoise removes the warning Tectonic prints when the system has
// no fontconfig configuration: it is harmless and means nothing to the user.
func dropFontconfigNoise(out string) string {
	if !strings.Contains(out, "Fontconfig error: Cannot load default config file") {
		return out
	}
	lines := strings.Split(out, "\n")
	kept := lines[:0]
	for _, l := range lines {
		if !strings.Contains(l, "Fontconfig error: Cannot load default config file") {
			kept = append(kept, l)
		}
	}
	return strings.Join(kept, "\n")
}

func hasError(ps []Problem) bool {
	for _, p := range ps {
		if p.Severity == "error" {
			return true
		}
	}
	return false
}

// limitedBuffer keeps the first maxOutput bytes and discards the rest.
type limitedBuffer struct{ bytes.Buffer }

func (b *limitedBuffer) Write(p []byte) (int, error) {
	if room := maxOutput - b.Len(); room > 0 {
		b.Buffer.Write(p[:min(len(p), room)])
	}
	return len(p), nil
}

// Runner allows one compile per project: a new request cancels the running one
// and waits for it to stop before starting, so two builds never share an outdir.
type Runner struct {
	Compiler Compiler

	mu      sync.Mutex
	running map[string]*slot
	act     map[string]*liveActivity
}

type slot struct {
	busy   sync.Mutex // held while a compile of this project runs
	cancel context.CancelFunc
}

// Compile runs j for the project key.
func (r *Runner) Compile(ctx context.Context, key string, j Job) (*Result, error) {
	r.mu.Lock()
	if r.running == nil {
		r.running = map[string]*slot{}
	}
	s := r.running[key]
	if s == nil {
		s = &slot{}
		r.running[key] = s
	}
	if s.cancel != nil {
		s.cancel()
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	s.cancel = cancel
	r.mu.Unlock()

	s.busy.Lock()
	defer s.busy.Unlock()
	if ctx.Err() != nil { // superseded while waiting for the previous build
		return &Result{Superseded: true, Problems: []Problem{}}, nil
	}
	state := "compiling"
	if _, queued := r.Compiler.(*Queue); queued {
		state = "queued" // until the queue grants a slot
	}
	act := r.startActivity(key, state)
	defer r.endActivity(key, act)
	ctx = WithReporter(ctx, func(e Event) { r.onEvent(act, e) })
	return r.Compiler.Compile(ctx, j)
}

// bin is the tectonic to run: Bin, else the one internal/tools finds.
func (t *Tectonic) bin() (string, error) { return tools.Resolve("tectonic", t.Bin) }
