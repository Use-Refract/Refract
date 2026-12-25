//go:build unix

package compile

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

// stageFor opens a stage and the build folder for a project with a main.tex.
func stageFor(t *testing.T) (s *texStage, out *dirHandle, project, jobs string) {
	t.Helper()
	project, jobs = t.TempDir(), filepath.Join(t.TempDir(), "jobs")
	write(t, project, "main.tex", "main")
	s = openStage(t, jobs, project)
	out, err := openOutDir(project)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { out.Close() })
	return s, out, project, jobs
}

func openStage(t *testing.T, jobs, project string) *texStage {
	t.Helper()
	s, err := newTexStage(context.Background(), jobs, project)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	return s
}

func content(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func missing(p string) bool {
	_, err := os.Lstat(p)
	return errors.Is(err, os.ErrNotExist)
}

func TestTexStageCopiesSources(t *testing.T) {
	s, _, project, _ := stageFor(t)
	write(t, project, "sec/a.tex", "a")
	write(t, project, ".git/config", "secret")
	write(t, project, ".refract/fonts/k/f.otf", "font")
	write(t, project, ".refract/build/main.pdf", "old")
	secret := filepath.Join(t.TempDir(), "secret")
	os.WriteFile(secret, []byte("secret"), 0o600)
	os.Symlink(secret, filepath.Join(project, "link.tex"))
	if err := syscall.Mkfifo(filepath.Join(project, "pipe.tex"), 0o600); err != nil {
		t.Fatal(err)
	}
	old := time.Unix(1_000_000_000, 0)
	os.Chtimes(filepath.Join(project, "sec/a.tex"), old, old)

	if err := s.CopySources(context.Background(), "main.tex", ""); err != nil {
		t.Fatal(err)
	}
	if got := content(t, filepath.Join(s.src, "main.tex")); got != "main" {
		t.Errorf("main.tex = %q", got)
	}
	for _, p := range []string{".git", ".refract", "link.tex", "pipe.tex"} {
		if !missing(filepath.Join(s.src, p)) {
			t.Errorf("%s was copied", p)
		}
	}
	if fi, err := os.Stat(filepath.Join(s.work, "sec")); err != nil || !fi.IsDir() {
		t.Errorf("work has no folder for sec/a.aux: %v", err)
	}
	if fi, err := os.Stat(filepath.Join(s.src, "sec/a.tex")); err != nil || !fi.ModTime().Equal(old) {
		t.Errorf("modification time not kept: %v", err)
	}

	// Whatever the document does to its copy, the person's file stays.
	copied := filepath.Join(s.src, "sec/a.tex")
	os.WriteFile(copied, []byte("changed"), 0o600)
	os.Chmod(copied, 0o777)
	os.Chtimes(copied, time.Now(), time.Now())
	fi, err := os.Stat(filepath.Join(project, "sec/a.tex"))
	if err != nil || fi.Mode().Perm() != 0o644 || !fi.ModTime().Equal(old) || content(t, filepath.Join(project, "sec/a.tex")) != "a" {
		t.Errorf("the project's file changed: %v %v", fi, err)
	}
}

func TestTexStageSetupAndFonts(t *testing.T) {
	s, _, project, _ := stageFor(t)
	write(t, project, ".refract/fonts/k/f.otf", "font")
	if err := s.CopySources(context.Background(), "main.tex", "one\ntwo"); err != nil {
		t.Fatal(err)
	}
	if got := content(t, filepath.Join(s.src, "main.tex")); got != "one two main" {
		t.Errorf("main.tex = %q", got)
	}
	if got := content(t, filepath.Join(s.src, ".refract/fonts/k/f.otf")); got != "font" {
		t.Errorf("font = %q", got)
	}
	if content(t, filepath.Join(project, "main.tex")) != "main" {
		t.Error("the project's main file changed")
	}
}

func TestTexStagePublish(t *testing.T) {
	s, out, project, _ := stageFor(t)
	build := filepath.Join(project, filepath.FromSlash(BuildDir))
	secret := filepath.Join(t.TempDir(), "secret")
	os.WriteFile(secret, []byte("secret"), 0o600)
	pdf := filepath.Join(s.work, "main.pdf")

	write(t, s.work, "main.pdf", "first")
	if err := s.Publish(out, "main.pdf", 100); err != nil || content(t, filepath.Join(build, "main.pdf")) != "first" {
		t.Fatalf("publish: %v", err)
	}
	for name, plant := range map[string]func() error{
		"symlink":   func() error { return os.Symlink(secret, pdf) },
		"fifo":      func() error { return syscall.Mkfifo(pdf, 0o600) },
		"folder":    func() error { return os.Mkdir(pdf, 0o700) },
		"too large": func() error { return os.WriteFile(pdf, make([]byte, 101), 0o600) },
		"missing":   func() error { return nil },
	} {
		os.RemoveAll(pdf)
		if err := plant(); err != nil {
			t.Fatal(err)
		}
		err := s.Publish(out, "main.pdf", 100)
		if err == nil || (name == "too large") != errors.Is(err, errOutputTooLarge) || (name == "missing") != errors.Is(err, os.ErrNotExist) {
			t.Errorf("%s: err = %v", name, err)
		}
		if got := content(t, filepath.Join(build, "main.pdf")); got != "first" {
			t.Errorf("%s: the previous PDF became %q", name, got)
		}
	}
	os.RemoveAll(pdf)
	os.WriteFile(pdf, make([]byte, 100), 0o600)
	if err := s.Publish(out, "main.pdf", 100); err != nil {
		t.Errorf("exactly the limit: %v", err)
	}
	if entries, _ := os.ReadDir(build); len(entries) != 1 {
		t.Errorf("temporary files left behind: %v", entries)
	}
}

// Folders swapped while the compile runs lead nowhere else: results are read
// from the work folder that was made and written to the one that was checked.
func TestTexStageKeepsItsFolders(t *testing.T) {
	s, out, project, _ := stageFor(t)
	outside, planted := t.TempDir(), t.TempDir()
	write(t, planted, "main.pdf", "planted")
	write(t, s.work, "main.pdf", "real")
	build := filepath.Join(project, filepath.FromSlash(BuildDir))
	for p, target := range map[string]string{build: outside, s.work: planted} {
		if err := os.Rename(p, p+".checked"); err != nil {
			t.Fatal(err)
		}
		if err := os.Symlink(target, p); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.Publish(out, "main.pdf", 100); err != nil {
		t.Fatal(err)
	}
	if got := content(t, filepath.Join(build+".checked", "main.pdf")); got != "real" {
		t.Errorf("published %q", got)
	}
	if !missing(filepath.Join(outside, "main.pdf")) {
		t.Error("wrote outside the project")
	}
}

func gzipFile(t *testing.T, p string, r io.Reader) {
	t.Helper()
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	z := gzip.NewWriter(f)
	if _, err := io.Copy(z, r); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestTexStageSyncTeX(t *testing.T) {
	s, out, project, _ := stageFor(t)
	build := filepath.Join(project, filepath.FromSlash(BuildDir))
	gzipFile(t, filepath.Join(s.work, "main.synctex.gz"), strings.NewReader("Input:1:"+s.src+"/./sec/a.tex\nInput:2:/tex/article.cls\n"))
	if err := s.PublishSyncTeX(out, "main.synctex.gz"); err != nil {
		t.Fatal(err)
	}
	read := func() string {
		f, err := os.Open(filepath.Join(build, "main.synctex.gz"))
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		z, err := gzip.NewReader(f)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(z)
		return string(b)
	}
	physical, _ := filepath.EvalSymlinks(project)
	want := "Input:1:" + physical + "/sec/a.tex\nInput:2:/tex/article.cls\n"
	if got := read(); got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	// A small file that unpacks to a huge one stops at the limit.
	gzipFile(t, filepath.Join(s.work, "main.synctex.gz"), strings.NewReader(strings.Repeat("x\n", 1<<20)))
	if err := copySyncPaths(s.workDir, out, "main.synctex.gz", s.src, project, 1<<20); !errors.Is(err, errOutputTooLarge) {
		t.Errorf("over the limit: %v", err)
	}
	if got := read(); got != want {
		t.Error("the previous file was replaced")
	}
}

func TestTexStageAux(t *testing.T) {
	s, out, project, jobs := stageFor(t)
	build := filepath.Join(project, filepath.FromSlash(BuildDir))
	write(t, s.work, "main.aux", "refs")
	write(t, s.work, "sec/a.aux", "a refs")
	write(t, s.work, "main.pdf", "pdf")
	os.Symlink("/etc/passwd", filepath.Join(s.work, "main.toc"))
	if err := s.SaveAux(out, "pdflatex"); err != nil {
		t.Fatal(err)
	}
	dir := s.work
	s.Close()
	if !missing(dir) {
		t.Fatal("the stage is still there")
	}

	s = openStage(t, jobs, project)
	if s.work != dir {
		t.Errorf("the stage moved from %s to %s", dir, s.work)
	}
	if err := s.LoadAux(out, "lualatex"); err != nil || !missing(filepath.Join(s.work, "main.aux")) {
		t.Errorf("another engine's files were used (%v)", err)
	}
	if err := s.LoadAux(out, "pdflatex"); err != nil {
		t.Fatal(err)
	}
	if content(t, filepath.Join(s.work, "main.aux")) != "refs" || content(t, filepath.Join(s.work, "sec/a.aux")) != "a refs" {
		t.Error("auxiliary files not restored")
	}
	if !missing(filepath.Join(s.work, "main.pdf")) || !missing(filepath.Join(s.work, "main.toc")) {
		t.Error("restored a result or a link")
	}

	// Too much to keep: the older copy goes too, it no longer matches.
	big, err := os.Create(filepath.Join(s.work, "big.aux"))
	if err != nil {
		t.Fatal(err)
	}
	big.Truncate(maxAuxTotal + 1)
	big.Close()
	if err := s.SaveAux(out, "pdflatex"); !errors.Is(err, errOutputTooLarge) {
		t.Errorf("over the limit: %v", err)
	}
	if !missing(filepath.Join(build, auxName("pdflatex"))) {
		t.Error("kept auxiliary files of an older compile")
	}
}

func TestTexStageRefusesHostileAux(t *testing.T) {
	for name, entry := range map[string]tar.Header{
		"parent":   {Typeflag: tar.TypeReg, Name: "../src/main.tex"},
		"absolute": {Typeflag: tar.TypeReg, Name: "/tmp/refract-aux"},
		"link":     {Typeflag: tar.TypeSymlink, Name: "x.aux", Linkname: "/etc"},
		"pdf":      {Typeflag: tar.TypeReg, Name: "main.pdf"},
	} {
		t.Run(name, func(t *testing.T) {
			s, out, project, _ := stageFor(t)
			p := filepath.Join(project, filepath.FromSlash(BuildDir), auxName("pdflatex"))
			f, err := os.Create(p)
			if err != nil {
				t.Fatal(err)
			}
			tw := tar.NewWriter(f)
			tw.WriteHeader(&tar.Header{Typeflag: tar.TypeReg, Name: "good.aux", Mode: 0o600})
			if err := tw.WriteHeader(&entry); err != nil {
				t.Fatal(err)
			}
			tw.Close()
			f.Close()
			if err := s.LoadAux(out, "pdflatex"); err == nil {
				t.Error("accepted")
			}
			if left, _ := os.ReadDir(s.work); len(left) != 0 {
				t.Errorf("left in work: %v", left)
			}
			if !missing(p) {
				t.Error("the bad copy was kept")
			}
		})
	}
}

func TestTexStageLockAndLeftovers(t *testing.T) {
	s, _, project, jobs := stageFor(t)
	ctx, cancel := context.WithTimeout(context.Background(), 150*time.Millisecond)
	defer cancel()
	if _, err := newTexStage(ctx, jobs, project); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("a stage in use: %v", err)
	}
	// A crashed compile's stage, with a folder that can't be listed.
	dead := filepath.Join(jobs, strings.Repeat("ab", 16))
	write(t, dead, "work/shut/x", "x")
	os.Chmod(filepath.Join(dead, "work/shut"), 0)
	write(t, jobs, "notes.txt", "not ours")

	openStage(t, jobs, t.TempDir())
	if !missing(dead) || !missing(dead+".lock") {
		t.Error("the leftover stage is still there")
	}
	if missing(s.work) {
		t.Error("removed a stage in use")
	}
	if missing(filepath.Join(jobs, "notes.txt")) {
		t.Error("removed a file that is not a stage")
	}
	// Freed while another waits: the next one gets it.
	got := make(chan error, 1)
	go func() {
		next, err := newTexStage(context.Background(), jobs, project)
		if err == nil {
			next.Close()
		}
		got <- err
	}()
	time.Sleep(20 * time.Millisecond)
	s.Close()
	select {
	case err := <-got:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("still waiting")
	}
}

func TestTexStageClosesOnce(t *testing.T) {
	s, _, project, jobs := stageFor(t)
	s.Close()
	next := openStage(t, jobs, project)
	s.Close()
	if missing(next.work) || missing(next.dir+".lock") {
		t.Error("closing a finished stage again removed the next one")
	}
}
