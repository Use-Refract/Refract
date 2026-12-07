package compile

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/ponytojas/Refract/internal/tools"
)

func TestBiberPath(t *testing.T) {
	sep := string(os.PathListSeparator)
	for _, c := range []struct{ biber, tree, path, want string }{
		{"", "", "/usr/bin", "/usr/bin"},
		{"/x/biber/tectonic-biber", "/x/biber", "/usr/bin", "/x/biber" + sep + "/usr/bin"},
		{"/x/biber/tectonic-biber", "/x/biber", "", "/x/biber"},
		{"/y/bin/tectonic-biber", "", "/usr/bin", filepath.FromSlash("/y/bin") + sep + "/usr/bin"}, // the folder as the OS writes it
	} {
		if got := biberPath(c.biber, c.tree, c.path); got != c.want {
			t.Errorf("biberPath(%q, %q, %q) = %q, want %q", c.biber, c.tree, c.path, got, c.want)
		}
	}
}

// A fake tectonic that writes the PATH it was given: only the biber folder is
// added in front, nothing else.
func TestCompilePutsBiberFolderFirstOnThePath(t *testing.T) {
	fakeTool(t, "tectonic", "printf '%s' \"$PATH\" > \"$3/path.txt\"\nprintf %%PDF > \"$3/main.pdf\"\n")
	t.Setenv("PATH", "/usr/bin"+string(os.PathListSeparator)+"/bin")
	for _, biber := range []string{"", "/opt/refract/biber"} {
		dir := t.TempDir()
		write(t, dir, "main.tex", "x")
		res, err := (&Tectonic{Timeout: 10 * time.Second, BiberTree: biber}).Compile(context.Background(), dir, "main.tex")
		if err != nil || !res.OK {
			t.Fatalf("res = %+v, err = %v", res, err)
		}
		got, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(BuildDir), "path.txt"))
		if err != nil {
			t.Fatal(err)
		}
		want := "/usr/bin" + string(os.PathListSeparator) + "/bin"
		if biber != "" {
			want = biber + string(os.PathListSeparator) + want
		}
		if string(got) != want {
			t.Errorf("BiberTree %q: PATH = %q, want %q", biber, got, want)
		}
	}
}

// The bwrap command lines, built without running bwrap.
func TestSandboxBindsBiber(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("no bubblewrap")
	}
	tmp := t.TempDir()
	tect := filepath.Join(tmp, "tectonic")
	if err := os.WriteFile(tect, []byte("#!/bin/sh\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	truePath, err := exec.LookPath("true")
	if err != nil {
		t.Skip("no true(1)")
	}
	job := func(biber, tree string) []string {
		s := &Sandbox{Bwrap: truePath, Prlimit: truePath}
		cmd, err := s.command(context.Background(), sandboxJob{
			Tectonic: tect, Args: []string{"main.tex"}, Bundle: tmp, Cache: tmp, Project: tmp, OutDir: tmp, WorkDir: tmp,
			Biber: biber, BiberTree: tree,
		})
		if err != nil {
			t.Fatal(err)
		}
		return cmd.Args
	}
	has := func(args []string, seq ...string) int {
		for i := range args {
			if i+len(seq) <= len(args) && slices.Equal(args[i:i+len(seq)], seq) {
				return i
			}
		}
		return -1
	}

	without := job("", "")
	if has(without, "--setenv", "PATH", "/usr/bin:/bin") < 0 {
		t.Errorf("without biber the PATH is the system's: %v", without)
	}

	// Bundled: the dedicated tree is bound whole and leads the PATH.
	with := job("/opt/refract/biber/tectonic-biber", "/opt/refract/biber")
	bind := has(with, "--ro-bind", "/opt/refract/biber", "/opt/refract/biber")
	if bind < 0 {
		t.Fatalf("the biber tree is not bound read-only: %v", with)
	}
	if bind < has(with, "--tmpfs", "/tmp") {
		t.Errorf("the biber bind comes before --tmpfs /tmp, which would hide it: %v", with)
	}
	if has(with, "--setenv", "PATH", "/opt/refract/biber:/usr/bin:/bin") < 0 {
		t.Errorf("the biber tree must lead the sandbox PATH: %v", with)
	}
	if has(with, "--bind", "/opt/refract/biber") >= 0 {
		t.Errorf("the biber tree must not be writable: %v", with)
	}

	// External: only the executable is visible, in a folder of its own.
	ext := filepath.Join(tmp, "server", "bin")
	if err := os.MkdirAll(ext, 0o755); err != nil {
		t.Fatal(err)
	}
	exe := filepath.Join(ext, "tectonic-biber")
	for _, f := range []string{exe, filepath.Join(ext, "secret.txt")} {
		if err := os.WriteFile(f, []byte("x"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	want := sandboxBiberDir + "/tectonic-biber"
	check := func(args []string, target string) {
		t.Helper()
		bind := has(args, "--ro-bind", target, want)
		if bind < 0 {
			t.Fatalf("only the executable %s should be bound at %s: %v", target, want, args)
		}
		if bind < has(args, "--tmpfs", "/tmp") {
			t.Errorf("the biber bind comes before --tmpfs /tmp: %v", args)
		}
		if has(args, "--setenv", "PATH", sandboxBiberDir+":/usr/bin:/bin") < 0 {
			t.Errorf("%s must lead the sandbox PATH: %v", sandboxBiberDir, args)
		}
		for _, a := range args {
			if a == ext || a == filepath.Dir(target) {
				t.Errorf("the executable's folder %q must not be visible: %v", a, args)
			}
		}
	}
	// t.TempDir may itself sit behind a symlink (macOS /var): compare resolved.
	resolvedExe, err := filepath.EvalSymlinks(exe)
	if err != nil {
		t.Fatal(err)
	}
	check(job(exe, ""), resolvedExe)

	link := filepath.Join(tmp, "link-biber")
	if err := os.Symlink(exe, link); err != nil {
		t.Fatal(err)
	}
	check(job(link, ""), resolvedExe)
}

// TestCompileBiblatex compiles a real biblatex document: it needs tectonic and
// a tectonic-biber 2.17 (REFRACT_BIBER_BIN or on the PATH), and a TeX bundle
// reachable (REFRACT_TECTONIC_BUNDLE, or Tectonic's default over the network).
func TestCompileBiblatex(t *testing.T) {
	if _, err := tools.Path("tectonic"); err != nil {
		t.Skip("no tectonic")
	}
	biberExe, biberTree := tools.Biber()
	if biberExe == "" {
		t.Skip("no tectonic-biber (set REFRACT_BIBER_BIN)")
	}
	dir := t.TempDir()
	for _, f := range []string{"main.tex", "refs.bib"} {
		b, err := os.ReadFile(filepath.Join("testdata", "biblatex", f))
		if err != nil {
			t.Fatal(err)
		}
		write(t, dir, f, string(b))
	}
	tect := &Tectonic{
		Timeout:   3 * time.Minute,
		Bundle:    os.Getenv("REFRACT_TECTONIC_BUNDLE"),
		CacheDir:  os.Getenv("TECTONIC_CACHE_DIR"),
		Biber:     biberExe,
		BiberTree: biberTree,
	}
	res, err := tect.Compile(context.Background(), dir, "main.tex")
	if err != nil {
		t.Fatal(err)
	}
	if !res.OK || res.PDF == "" {
		t.Fatalf("not ok: %+v\n%s", res, res.Output)
	}
	if !strings.Contains(res.Output, "tectonic-biber") {
		t.Errorf("Tectonic did not run tectonic-biber:\n%s", res.Output)
	}
	build := filepath.Join(dir, filepath.FromSlash(BuildDir))
	// Tectonic keeps no .bbl, but biber's log shows it wrote one without errors.
	blg, err := os.ReadFile(filepath.Join(build, "main.blg"))
	if err != nil || !strings.Contains(string(blg), "Output to main.bbl") || strings.Contains(string(blg), "ERROR") {
		t.Errorf("biber did not produce the bibliography: %v\n%s", err, blg)
	}
	log, _ := os.ReadFile(filepath.Join(build, "main.log"))
	for _, bad := range []string{"undefined", "Citation `", "Please (re)run Biber"} {
		if strings.Contains(string(log), bad) {
			t.Errorf("main.log contains %q", bad)
		}
	}
}
