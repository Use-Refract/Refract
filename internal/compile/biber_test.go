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
	for _, c := range []struct{ biber, path, want string }{
		{"", "/usr/bin", "/usr/bin"},
		{"/x/biber", "/usr/bin", "/x/biber" + sep + "/usr/bin"},
		{"/x/biber", "", "/x/biber"},
	} {
		if got := biberPath(c.biber, c.path); got != c.want {
			t.Errorf("biberPath(%q, %q) = %q, want %q", c.biber, c.path, got, c.want)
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
		res, err := (&Tectonic{Timeout: 10 * time.Second, BiberDir: biber}).Compile(context.Background(), dir, "main.tex")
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
			t.Errorf("BiberDir %q: PATH = %q, want %q", biber, got, want)
		}
	}
}

// The bwrap command line, built without running bwrap: the biber folder is
// bound read-only after the fresh /tmp (so a folder under /tmp survives) and
// leads the sandbox's PATH.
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
	job := func(biber string) []string {
		s := &Sandbox{Bwrap: truePath, Prlimit: truePath}
		cmd, err := s.command(context.Background(), sandboxJob{
			Tectonic: tect, Args: []string{"main.tex"}, Bundle: tmp, Cache: tmp, Project: tmp, OutDir: tmp, WorkDir: tmp,
			BiberDir: biber,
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

	without := job("")
	if has(without, "--setenv", "PATH", "/usr/bin:/bin") < 0 {
		t.Errorf("without biber the PATH is the system's: %v", without)
	}
	with := job("/opt/refract/biber")
	bind := has(with, "--ro-bind", "/opt/refract/biber", "/opt/refract/biber")
	if bind < 0 {
		t.Fatalf("the biber folder is not bound read-only: %v", with)
	}
	if bind < has(with, "--tmpfs", "/tmp") {
		t.Errorf("the biber bind comes before --tmpfs /tmp, which would hide it: %v", with)
	}
	if has(with, "--setenv", "PATH", "/opt/refract/biber:/usr/bin:/bin") < 0 {
		t.Errorf("the biber folder must lead the sandbox PATH: %v", with)
	}
	if has(with, "--bind", "/opt/refract/biber") >= 0 {
		t.Errorf("the biber folder must not be writable: %v", with)
	}
}

// TestCompileBiblatex compiles a real biblatex document: it needs tectonic and
// a tectonic-biber 2.17 (REFRACT_BIBER_BIN or on the PATH), and a TeX bundle
// reachable (REFRACT_TECTONIC_BUNDLE, or Tectonic's default over the network).
func TestCompileBiblatex(t *testing.T) {
	if _, err := tools.Path("tectonic"); err != nil {
		t.Skip("no tectonic")
	}
	biberDir := tools.BiberDir()
	if biberDir == "" {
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
		Timeout:  3 * time.Minute,
		Bundle:   os.Getenv("REFRACT_TECTONIC_BUNDLE"),
		CacheDir: os.Getenv("TECTONIC_CACHE_DIR"),
		BiberDir: biberDir,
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
