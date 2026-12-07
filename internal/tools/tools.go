// Package tools finds the external programs Refract runs: tectonic, synctex,
// rg and git, and the optional biber.
//
// Each is looked up, in this order, in:
//
//  1. its REFRACT_<NAME>_BIN override (REFRACT_TECTONIC_BIN, REFRACT_SYNCTEX_BIN,
//     REFRACT_RG_BIN, REFRACT_GIT_BIN). A set override is final: if it names
//     nothing runnable the tool is reported missing, never silently replaced.
//  2. the bundled folder next to the executable: <exe dir>/../libexec/refract/
//     on Unix-likes, the executable's own folder on Windows (symlinks of the
//     executable are resolved first).
//  3. the PATH.
//
// On Unix a bundled tool is ignored, and the reason logged once, when it or any
// folder up to the parent of the bundled folder is writable by group or others
// or owned by neither the current user nor root. On Windows the executable's
// own folder is trusted as it is: install Refract where only administrators can
// write.
//
// biber is optional and special: Tectonic 0.17 runs a program named
// tectonic-biber found on its PATH, and the bundled biblatex (3.17) needs
// biber 2.17 exactly, so a plain `biber` on the PATH is never used. Find("biber")
// looks for tectonic-biber (REFRACT_BIBER_BIN names one), and Biber returns the
// executable and, only for the bundled one, its dedicated tree.
//
// Callers always run the absolute path Find returns. A bundled Git lives in its
// own tree (see below) and is told, through GitEnv, to use only that tree's
// helpers and templates, never the system's.
//
// The bundled folder (Dir) holds:
//
//	tectonic  synctex  rg                 the three single-file tools (".exe" on Windows)
//	git/bin/git                           the git executable (macOS, Linux)
//	git/libexec/git-core/                 Git's helpers (GIT_EXEC_PATH)
//	git/share/git-core/templates/         optional; Git's init templates (GIT_TEMPLATE_DIR)
//	biber/tectonic-biber                  optional; a script that runs the Perl tree in biber/perl/
//
// On Windows git/ is an unmodified MinGit tree: git/cmd/git.exe is run, and it
// finds its helpers and templates under git/ucrt64/ by itself.
package tools

import (
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
)

// Names of the tools, in the order they are reported.
var Names = []string{"git", "tectonic", "synctex", "rg"}

// Optional are the tools Refract works without: they are logged, but not
// reported as missing to the web app.
var Optional = []string{"biber"}

// BiberBinary is the name Tectonic looks for on its PATH.
const BiberBinary = "tectonic-biber"

// Where a tool was found.
const (
	SourceEnv     = "env"
	SourceBundled = "bundled"
	SourcePath    = "path"
)

// Tool is the result of looking one tool up. Path is empty when it is missing.
type Tool struct {
	Name   string `json:"name"`
	Path   string `json:"path,omitempty"`
	Source string `json:"source,omitempty"`
}

// Found reports whether the tool can be run.
func (t Tool) Found() bool { return t.Path != "" }

// executable and goos are replaced in tests.
var (
	executable = os.Executable
	goos       = runtime.GOOS
)

// EnvVar is the override variable of a tool: REFRACT_TECTONIC_BIN for "tectonic".
func EnvVar(name string) string { return "REFRACT_" + strings.ToUpper(name) + "_BIN" }

// Dir is the bundled folder, or "" when the executable's location is unknown.
func Dir() string {
	exe, err := executable()
	if err != nil {
		return ""
	}
	if r, err := filepath.EvalSymlinks(exe); err == nil {
		exe = r
	}
	d := filepath.Dir(exe)
	if goos == "windows" {
		return d
	}
	return filepath.Join(d, "..", "libexec", "refract")
}

func exeName(name string) string {
	if goos == "windows" {
		return name + ".exe"
	}
	return name
}

// Resource is the path of a file or folder shipped next to the tools (the
// bundled folder's `name`), or "" when it isn't there or isn't trusted: the
// location must pass trusted, and so must everything inside a folder.
func Resource(name string) string {
	dir := Dir()
	if dir == "" {
		return ""
	}
	p := filepath.Join(dir, name)
	if _, err := os.Stat(p); err != nil || !trusted(dir, p) {
		return ""
	}
	if why := treeUnsafe(p); why != "" {
		if _, seen := warned.LoadOrStore(p, true); !seen {
			slog.Warn("ignoring bundled resource", "resource", p, "why", why)
		}
		return ""
	}
	return filepath.Clean(p)
}

// bundled is where name lives inside Dir().
func bundled(dir, name string) string {
	if name == "biber" {
		return filepath.Join(dir, "biber", exeName(BiberBinary))
	}
	if name == "git" {
		if goos == "windows" {
			return filepath.Join(dir, "git", "cmd", "git.exe")
		}
		return filepath.Join(dir, "git", "bin", exeName(name))
	}
	return filepath.Join(dir, exeName(name))
}

var warned sync.Map // paths already logged as untrusted

// trusted reports whether the bundled program p may be run. On Unix neither p
// nor any folder from p up to the parent of the bundled folder may be writable
// by group or others, or owned by anyone but the current user or root: anyone
// who could replace them could run code as the user. The reason is logged once.
func trusted(dir, p string) bool {
	if goos == "windows" {
		return true
	}
	stop := filepath.Dir(filepath.Clean(dir))
	for q := filepath.Clean(p); ; q = filepath.Dir(q) {
		if why := unsafe(q); why != "" {
			if _, seen := warned.LoadOrStore(q, true); !seen {
				slog.Warn("ignoring bundled tool", "tool", p, "why", why)
			}
			return false
		}
		if q == stop || q == filepath.Dir(q) {
			return true
		}
	}
}

func runnable(p string) bool {
	fi, err := os.Stat(p)
	if err != nil || fi.IsDir() {
		return false
	}
	return goos == "windows" || fi.Mode()&0o111 != 0
}

// Find looks name up as described in the package documentation.
func Find(name string) Tool {
	t := Tool{Name: name}
	if v := os.Getenv(EnvVar(name)); v != "" {
		if p, err := exec.LookPath(v); err == nil {
			if abs, err := filepath.Abs(p); err == nil {
				t.Path, t.Source = abs, SourceEnv
			}
		}
		return t
	}
	if dir := Dir(); dir != "" {
		if p := bundled(dir, name); runnable(p) && trusted(dir, p) {
			why := ""
			if name == "git" && goos != "windows" {
				why = gitTreeUnsafe(dir)
			}
			if name == "biber" {
				why = treeUnsafe(filepath.Join(dir, "biber"))
			}
			if why == "" {
				t.Path, t.Source = filepath.Clean(p), SourceBundled
				return t
			}
			if _, seen := warned.LoadOrStore(p+":git-tree", true); !seen {
				slog.Warn("ignoring bundled tool", "tool", p, "why", why)
			}
		}
	}
	lookup := name
	if name == "biber" {
		lookup = BiberBinary // never a plain biber: its version must match biblatex
	}
	if p, err := exec.LookPath(lookup); err == nil {
		if abs, err := filepath.Abs(p); err == nil {
			t.Path, t.Source = abs, SourcePath
		}
	}
	return t
}

// Biber returns the tectonic-biber Find("biber") returns (exe, absolute; ""
// when biber isn't available) and tree, the dedicated bundled folder holding it
// and its Perl tree, only when it is the bundled one. For a biber from
// REFRACT_BIBER_BIN or the PATH, tree is "": its folder is not Refract's to
// expose (it may hold unrelated files), so the compile sandbox mounts only exe.
func Biber() (exe, tree string) {
	t := Find("biber")
	if !t.Found() {
		return "", ""
	}
	if t.Source == SourceBundled {
		return t.Path, filepath.Dir(t.Path)
	}
	return t.Path, ""
}

// Path returns the absolute path of a tool, or an error when it is missing.
func Path(name string) (string, error) {
	t := Find(name)
	if !t.Found() {
		return "", fmt.Errorf("%s: %w", name, exec.ErrNotFound)
	}
	return t.Path, nil
}

// Resolve uses an explicit executable when provided, or the standard lookup.
func Resolve(name, override string) (string, error) {
	if override == "" {
		return Path(name)
	}
	p, err := exec.LookPath(override)
	if err != nil {
		return "", err
	}
	return filepath.Abs(p)
}

// All looks every tool up, the optional ones last.
func All() []Tool {
	var out []Tool
	for _, n := range append(slices.Clone(Names), Optional...) {
		out = append(out, Find(n))
	}
	return out
}

// IsOptional reports whether Refract works without the tool.
func IsOptional(name string) bool { return slices.Contains(Optional, name) }

// Missing lists the names of the required tools that weren't found.
func Missing() []string {
	var out []string
	for _, t := range All() {
		if !t.Found() && !IsOptional(t.Name) {
			out = append(out, t.Name)
		}
	}
	return out
}

// GitEnv is the environment to add when running the git at gitPath. For a
// bundled Git it points Git at its own helpers and templates and ignores the
// system configuration; for any other Git it adds nothing. MinGit on Windows
// finds its own helpers, and a GIT_EXEC_PATH would break them, so it only
// gets GIT_CONFIG_NOSYSTEM.
func GitEnv(gitPath string) []string {
	dir := Dir()
	if dir == "" || gitPath == "" {
		return nil
	}
	root := filepath.Join(dir, "git")
	if filepath.Clean(gitPath) != filepath.Clean(bundled(dir, "git")) {
		return nil
	}
	if goos == "windows" {
		return []string{"GIT_CONFIG_NOSYSTEM=1"}
	}
	env := []string{
		"GIT_EXEC_PATH=" + filepath.Join(root, "libexec", "git-core"),
		"GIT_CONFIG_NOSYSTEM=1",
	}
	if t := filepath.Join(root, "share", "git-core", "templates"); isDir(t) {
		env = append(env, "GIT_TEMPLATE_DIR="+t)
	}
	return env
}

func isDir(p string) bool {
	fi, err := os.Stat(p)
	return err == nil && fi.IsDir()
}

// Features says what stops working without each tool.
var Features = map[string]string{
	"git":      "project creation and history",
	"tectonic": "compiling",
	"synctex":  "source and PDF jumps",
	"rg":       "the assistant's search",
	"biber":    "biblatex with backend=biber",
}

// Hint tells what to do about a missing tool, for the log.
func Hint(name string) string {
	switch {
	case name == "git" && goos == "darwin":
		return "the Refract installation is incomplete: reinstall Refract, or install git (xcode-select --install) and restart; REFRACT_GIT_BIN names another git"
	case name == "git" && goos == "windows":
		return "the Refract installation is incomplete: reinstall Refract, or install Git for Windows and restart; REFRACT_GIT_BIN names another git"
	case name == "git":
		return "install git with the system's package manager (for example apt install git), or set REFRACT_GIT_BIN"
	case name == "biber":
		return "this installation lacks biber: reinstall Refract, or set " + EnvVar(name) + " to a tectonic-biber 2.17 executable (a plain biber is not used: its version must match the TeX bundle's biblatex)"
	default:
		return "install it, or set " + EnvVar(name)
	}
}
